use std::ops::Range;

use gpui::{
    App, Bounds, ClipboardItem, Context, CursorStyle, Element, ElementId, ElementInputHandler,
    Entity, EntityInputHandler, FocusHandle, Focusable, GlobalElementId, KeyBinding, LayoutId,
    MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, PaintQuad, Pixels, Point,
    ShapedLine, SharedString, Style, TextRun, UTF16Selection, UnderlineStyle, Window, actions, div,
    fill, point, prelude::*, px, relative, rgba, size,
};
use unicode_segmentation::UnicodeSegmentation;

use crate::theme::JiTheme;

actions!(
    ji_text_input,
    [
        Backspace,
        Delete,
        Left,
        Right,
        Up,
        Down,
        SelectLeft,
        SelectRight,
        SelectAll,
        Home,
        End,
        Paste,
        Cut,
        Copy,
        Newline,
    ]
);

pub fn bind_text_input_keys(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("backspace", Backspace, Some("JiTextInput")),
        KeyBinding::new("delete", Delete, Some("JiTextInput")),
        KeyBinding::new("left", Left, Some("JiTextInput")),
        KeyBinding::new("right", Right, Some("JiTextInput")),
        KeyBinding::new("up", Up, Some("JiTextInput")),
        KeyBinding::new("down", Down, Some("JiTextInput")),
        KeyBinding::new("shift-left", SelectLeft, Some("JiTextInput")),
        KeyBinding::new("shift-right", SelectRight, Some("JiTextInput")),
        KeyBinding::new("cmd-a", SelectAll, Some("JiTextInput")),
        KeyBinding::new("ctrl-a", SelectAll, Some("JiTextInput")),
        KeyBinding::new("cmd-v", Paste, Some("JiTextInput")),
        KeyBinding::new("ctrl-v", Paste, Some("JiTextInput")),
        KeyBinding::new("cmd-c", Copy, Some("JiTextInput")),
        KeyBinding::new("ctrl-c", Copy, Some("JiTextInput")),
        KeyBinding::new("cmd-x", Cut, Some("JiTextInput")),
        KeyBinding::new("ctrl-x", Cut, Some("JiTextInput")),
        KeyBinding::new("home", Home, Some("JiTextInput")),
        KeyBinding::new("end", End, Some("JiTextInput")),
        KeyBinding::new("enter", Newline, Some("JiTextInput")),
    ]);
}

#[derive(Clone)]
struct VisualLineMeta {
    byte_range: Range<usize>,
    shaped: ShapedLine,
}

pub struct TextInput {
    focus_handle: FocusHandle,
    content: SharedString,
    placeholder: SharedString,
    selected_range: Range<usize>,
    selection_reversed: bool,
    marked_range: Option<Range<usize>>,
    last_lines: Vec<VisualLineMeta>,
    last_line_height: Pixels,
    last_bounds: Option<Bounds<Pixels>>,
    is_selecting: bool,
    pub is_secret: bool,
    pub is_multiline: bool,
    pub theme: JiTheme,
}

impl TextInput {
    pub fn new(
        cx: &mut Context<Self>,
        placeholder: impl Into<SharedString>,
        initial: impl Into<SharedString>,
        is_secret: bool,
        is_multiline: bool,
        theme: JiTheme,
    ) -> Self {
        let initial_str: SharedString = initial.into();
        let len = initial_str.len();
        Self {
            focus_handle: cx.focus_handle(),
            content: initial_str,
            placeholder: placeholder.into(),
            selected_range: len..len,
            selection_reversed: false,
            marked_range: None,
            last_lines: Vec::new(),
            last_line_height: px(20.0),
            last_bounds: None,
            is_selecting: false,
            is_secret,
            is_multiline,
            theme,
        }
    }

    pub fn value(&self) -> String {
        self.content.to_string()
    }

    pub fn set_value(&mut self, val: impl Into<SharedString>, cx: &mut Context<Self>) {
        let s: SharedString = val.into();
        let len = s.len();
        self.content = s;
        self.selected_range = len..len;
        self.selection_reversed = false;
        self.marked_range = None;
        cx.notify();
    }

    pub fn clear(&mut self, cx: &mut Context<Self>) {
        self.set_value("", cx);
    }

    pub fn set_theme(&mut self, theme: JiTheme, cx: &mut Context<Self>) {
        self.theme = theme;
        cx.notify();
    }

    fn left(&mut self, _: &Left, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.previous_boundary(self.cursor_offset()), window, cx);
        } else {
            self.move_to(self.selected_range.start, window, cx);
        }
    }

    fn right(&mut self, _: &Right, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.next_boundary(self.selected_range.end), window, cx);
        } else {
            self.move_to(self.selected_range.end, window, cx);
        }
    }

    fn up(&mut self, _: &Up, window: &mut Window, cx: &mut Context<Self>) {
        if !self.is_multiline || self.last_lines.is_empty() {
            self.move_to(0, window, cx);
            return;
        }
        let cursor = self.cursor_offset();
        let (line_idx, x) = self.line_and_x_for_offset(cursor);
        if line_idx == 0 {
            self.move_to(0, window, cx);
        } else {
            let target = &self.last_lines[line_idx - 1];
            let local_idx = target.shaped.closest_index_for_x(x);
            let next = (target.byte_range.start + local_idx).min(target.byte_range.end);
            self.move_to(next, window, cx);
        }
    }

    fn down(&mut self, _: &Down, window: &mut Window, cx: &mut Context<Self>) {
        if !self.is_multiline || self.last_lines.is_empty() {
            self.move_to(self.content.len(), window, cx);
            return;
        }
        let cursor = self.cursor_offset();
        let (line_idx, x) = self.line_and_x_for_offset(cursor);
        if line_idx + 1 >= self.last_lines.len() {
            self.move_to(self.content.len(), window, cx);
        } else {
            let target = &self.last_lines[line_idx + 1];
            let local_idx = target.shaped.closest_index_for_x(x);
            let next = (target.byte_range.start + local_idx).min(target.byte_range.end);
            self.move_to(next, window, cx);
        }
    }

    fn select_left(&mut self, _: &SelectLeft, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.previous_boundary(self.cursor_offset()), window, cx);
    }

    fn select_right(&mut self, _: &SelectRight, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.next_boundary(self.cursor_offset()), window, cx);
    }

    fn select_all(&mut self, _: &SelectAll, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
        self.select_to(self.content.len(), window, cx);
    }

    fn home(&mut self, _: &Home, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
    }

    fn end(&mut self, _: &End, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.content.len(), window, cx);
    }

    fn newline(&mut self, _: &Newline, window: &mut Window, cx: &mut Context<Self>) {
        if self.is_multiline {
            self.replace_text_in_range(None, "\n", window, cx);
        }
    }

    fn backspace(&mut self, _: &Backspace, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            let prev = self.previous_boundary(self.cursor_offset());
            if self.cursor_offset() == prev {
                return;
            }
            self.select_to(prev, window, cx);
        }
        self.replace_text_in_range(None, "", window, cx);
    }

    fn delete(&mut self, _: &Delete, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            let next = self.next_boundary(self.cursor_offset());
            if self.cursor_offset() == next {
                return;
            }
            self.select_to(next, window, cx);
        }
        self.replace_text_in_range(None, "", window, cx);
    }

    fn on_mouse_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.is_selecting = true;
        window.focus(&self.focus_handle, cx);
        if event.modifiers.shift {
            self.select_to(self.index_for_mouse_position(event.position), window, cx);
        } else {
            self.move_to(self.index_for_mouse_position(event.position), window, cx);
        }
    }

    fn on_mouse_up(&mut self, _: &MouseUpEvent, _window: &mut Window, _: &mut Context<Self>) {
        self.is_selecting = false;
    }

    fn on_mouse_move(
        &mut self,
        event: &MouseMoveEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.is_selecting {
            self.select_to(self.index_for_mouse_position(event.position), window, cx);
        }
    }

    fn paste(&mut self, _: &Paste, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            let sanitized = if self.is_multiline {
                text
            } else {
                text.replace('\n', " ")
            };
            self.replace_text_in_range(None, &sanitized, window, cx);
        }
    }

    fn copy(&mut self, _: &Copy, _: &mut Window, cx: &mut Context<Self>) {
        if !self.selected_range.is_empty() && !self.is_secret {
            cx.write_to_clipboard(ClipboardItem::new_string(
                self.content[self.selected_range.clone()].to_string(),
            ));
        }
    }

    fn cut(&mut self, _: &Cut, window: &mut Window, cx: &mut Context<Self>) {
        if !self.selected_range.is_empty() {
            if !self.is_secret {
                cx.write_to_clipboard(ClipboardItem::new_string(
                    self.content[self.selected_range.clone()].to_string(),
                ));
            }
            self.replace_text_in_range(None, "", window, cx);
        }
    }

    fn move_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        let clamped = offset.min(self.content.len());
        self.selected_range = clamped..clamped;
        self.selection_reversed = false;
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn cursor_offset(&self) -> usize {
        if self.selection_reversed {
            self.selected_range.start
        } else {
            self.selected_range.end
        }
    }

    fn line_and_x_for_offset(&self, offset: usize) -> (usize, Pixels) {
        for (idx, meta) in self.last_lines.iter().enumerate() {
            if offset >= meta.byte_range.start && offset <= meta.byte_range.end {
                let rel = (offset - meta.byte_range.start).min(meta.shaped.text.len());
                return (idx, meta.shaped.x_for_index(rel));
            }
        }
        if let Some(last) = self.last_lines.last() {
            return (
                self.last_lines.len() - 1,
                last.shaped.x_for_index(last.shaped.text.len()),
            );
        }
        (0, px(0.0))
    }

    fn index_for_mouse_position(&self, position: Point<Pixels>) -> usize {
        if self.content.is_empty() {
            return 0;
        }
        let Some(bounds) = self.last_bounds.as_ref() else {
            return self.content.len();
        };
        if self.last_lines.is_empty() || self.is_secret {
            return self.content.len();
        }
        if position.y < bounds.top() {
            return 0;
        }
        let lh = self.last_line_height.max(px(1.0));
        let rel_y = (position.y - bounds.top()).max(px(0.0));
        let line_idx = ((rel_y / lh) as usize).min(self.last_lines.len() - 1);
        let meta = &self.last_lines[line_idx];
        let local_idx = meta.shaped.closest_index_for_x(position.x - bounds.left());
        (meta.byte_range.start + local_idx)
            .min(meta.byte_range.end)
            .min(self.content.len())
    }

    fn select_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        let clamped = offset.min(self.content.len());
        if self.selection_reversed {
            self.selected_range.start = clamped;
        } else {
            self.selected_range.end = clamped;
        }
        if self.selected_range.end < self.selected_range.start {
            self.selection_reversed = !self.selection_reversed;
            self.selected_range = self.selected_range.end..self.selected_range.start;
        }
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn offset_from_utf16(&self, offset: usize) -> usize {
        let mut utf8_offset = 0;
        let mut utf16_count = 0;
        for ch in self.content.chars() {
            if utf16_count >= offset {
                break;
            }
            utf16_count += ch.len_utf16();
            utf8_offset += ch.len_utf8();
        }
        utf8_offset
    }

    fn offset_to_utf16(&self, offset: usize) -> usize {
        let mut utf16_offset = 0;
        let mut utf8_count = 0;
        for ch in self.content.chars() {
            if utf8_count >= offset {
                break;
            }
            utf8_count += ch.len_utf8();
            utf16_offset += ch.len_utf16();
        }
        utf16_offset
    }

    fn range_to_utf16(&self, range: &Range<usize>) -> Range<usize> {
        self.offset_to_utf16(range.start)..self.offset_to_utf16(range.end)
    }

    fn range_from_utf16(&self, range_utf16: &Range<usize>) -> Range<usize> {
        self.offset_from_utf16(range_utf16.start)..self.offset_from_utf16(range_utf16.end)
    }

    fn previous_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .rev()
            .find_map(|(idx, _)| (idx < offset).then_some(idx))
            .unwrap_or(0)
    }

    fn next_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .find_map(|(idx, _)| (idx > offset).then_some(idx))
            .unwrap_or(self.content.len())
    }
}

impl Focusable for TextInput {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl EntityInputHandler for TextInput {
    fn text_for_range(
        &mut self,
        range_utf16: Range<usize>,
        actual_range: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<String> {
        let range = self.range_from_utf16(&range_utf16);
        actual_range.replace(self.range_to_utf16(&range));
        Some(self.content[range].to_string())
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        Some(UTF16Selection {
            range: self.range_to_utf16(&self.selected_range),
            reversed: self.selection_reversed,
        })
    }

    fn set_selected_text_range(
        &mut self,
        range_utf16: Range<usize>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.selected_range = self.range_from_utf16(&range_utf16);
        self.selection_reversed = false;
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn text_length_utf16(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> Option<usize> {
        Some(self.content.encode_utf16().count())
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Range<usize>> {
        self.marked_range
            .as_ref()
            .map(|range| self.range_to_utf16(range))
    }

    fn unmark_text(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.marked_range = None;
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = range_utf16
            .as_ref()
            .map(|r| self.range_from_utf16(r))
            .or_else(|| self.marked_range.clone())
            .unwrap_or_else(|| self.selected_range.clone());
        let start = range.start.min(self.content.len());
        let end = range.end.min(self.content.len());

        self.content =
            (self.content[0..start].to_owned() + new_text + &self.content[end..]).into();
        let next_pos = start + new_text.len();
        self.selected_range = next_pos..next_pos;
        self.selection_reversed = false;
        self.marked_range = None;
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_range_utf16: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = range_utf16
            .as_ref()
            .map(|r| self.range_from_utf16(r))
            .or_else(|| self.marked_range.clone())
            .unwrap_or_else(|| self.selected_range.clone());
        let start = range.start.min(self.content.len());
        let end = range.end.min(self.content.len());

        self.content =
            (self.content[0..start].to_owned() + new_text + &self.content[end..]).into();
        if !new_text.is_empty() {
            self.marked_range = Some(start..start + new_text.len());
        } else {
            self.marked_range = None;
        }
        let insertion_start_utf16 = self.offset_to_utf16(start);
        let inserted_len_utf16 = new_text.encode_utf16().count();
        self.selected_range = new_selected_range_utf16
            .map(|selected| {
                self.range_from_utf16(
                    &(insertion_start_utf16 + selected.start.min(inserted_len_utf16)
                        ..insertion_start_utf16 + selected.end.min(inserted_len_utf16)),
                )
            })
            .unwrap_or(start + new_text.len()..start + new_text.len());
        self.selection_reversed = false;
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        if self.last_lines.is_empty() {
            return None;
        }
        let range = self.range_from_utf16(&range_utf16);
        let (line_idx, start_x) = self.line_and_x_for_offset(range.start);
        let (_, end_x) = self.line_and_x_for_offset(range.end);
        let top = bounds.top() + self.last_line_height * line_idx as f32;
        Some(Bounds::from_corners(
            point(bounds.left() + start_x, top),
            point(bounds.left() + end_x, top + self.last_line_height),
        ))
    }

    fn selection_bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Bounds<Pixels>> {
        self.bounds_for_range(range_utf16, bounds, window, cx)
            .into_iter()
            .collect()
    }

    fn character_index_for_point(
        &mut self,
        pt: Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        let idx = self.index_for_mouse_position(pt);
        Some(self.offset_to_utf16(idx))
    }
}

struct TextElement {
    input: Entity<TextInput>,
}

struct PrepaintState {
    lines: Vec<VisualLineMeta>,
    line_height: Pixels,
    cursor: Option<PaintQuad>,
    selections: Vec<PaintQuad>,
}

/// Split text into visual ranges respecting explicit '\n' and soft-wrapping long lines.
fn build_visual_ranges(text: &str, max_chars_per_line: usize) -> Vec<Range<usize>> {
    if text.is_empty() {
        return vec![0..0];
    }
    let mut out = Vec::new();
    let mut offset = 0usize;
    for raw_line in text.split('\n') {
        let line_start = offset;
        let line_end = line_start + raw_line.len();
        if raw_line.is_empty() {
            out.push(line_start..line_start);
        } else {
            let mut seg_start = line_start;
            let mut count = 0usize;
            for (rel_idx, ch) in raw_line.char_indices() {
                let w = if ch.is_ascii() { 1 } else { 2 };
                if count + w > max_chars_per_line && count > 0 {
                    out.push(seg_start..line_start + rel_idx);
                    seg_start = line_start + rel_idx;
                    count = 0;
                }
                count += w;
            }
            out.push(seg_start..line_end);
        }
        offset = line_end + 1; // skip '\n'
    }
    out
}

impl Element for TextElement {
    type RequestLayoutState = ();
    type PrepaintState = PrepaintState;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let input = self.input.read(cx);
        let lh = window.line_height();
        let line_count = if input.is_multiline {
            build_visual_ranges(&input.content, 76).len().max(6)
        } else {
            1
        };
        let mut style = Style::default();
        style.size.width = relative(1.0).into();
        style.size.height = (lh * line_count as f32).into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let input = self.input.read(cx);
        let content = input.content.clone();
        let selected_range = input.selected_range.clone();
        let cursor = input.cursor_offset();
        let theme = input.theme;
        let is_secret = input.is_secret;
        let is_multiline = input.is_multiline;
        let style = window.text_style();
        let font_size = style.font_size.to_pixels(window.rem_size());
        let line_height = window.line_height();

        if content.is_empty() {
            let placeholder = input.placeholder.clone();
            let run = TextRun {
                len: placeholder.len(),
                font: style.font(),
                color: theme.text_tertiary.into(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window
                .text_system()
                .shape_line(placeholder, font_size, &[run], None);
            let cursor_quad = Some(fill(
                Bounds::new(
                    point(bounds.left(), bounds.top()),
                    size(px(1.5), line_height),
                ),
                theme.accent_hsla(),
            ));
            return PrepaintState {
                lines: vec![VisualLineMeta {
                    byte_range: 0..0,
                    shaped,
                }],
                line_height,
                cursor: cursor_quad,
                selections: Vec::new(),
            };
        }

        if is_secret {
            let masked: SharedString = "•".repeat(content.chars().count()).into();
            let run = TextRun {
                len: masked.len(),
                font: style.font(),
                color: theme.text_primary.into(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window
                .text_system()
                .shape_line(masked.clone(), font_size, &[run], None);
            let cursor_x = shaped.x_for_index(masked.len());
            return PrepaintState {
                lines: vec![VisualLineMeta {
                    byte_range: 0..content.len(),
                    shaped,
                }],
                line_height,
                cursor: Some(fill(
                    Bounds::new(
                        point(bounds.left() + cursor_x, bounds.top()),
                        size(px(1.5), line_height),
                    ),
                    theme.accent_hsla(),
                )),
                selections: Vec::new(),
            };
        }

        let ranges = if is_multiline {
            // Estimate chars per line from current bounds width (~7.5px per half-width char)
            let est = ((f32::from(bounds.size.width) / 7.5).floor() as usize).clamp(24, 110);
            build_visual_ranges(&content, est)
        } else {
            vec![0..content.len()]
        };

        let mut lines = Vec::with_capacity(ranges.len());
        let mut selections = Vec::new();
        let mut cursor_quad = None;

        for (line_idx, range) in ranges.into_iter().enumerate() {
            let slice: SharedString = content[range.clone()].to_string().into();
            let base_run = TextRun {
                len: slice.len(),
                font: style.font(),
                color: theme.text_primary.into(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };

            let runs = if let Some(marked) = input.marked_range.as_ref()
                && marked.end > range.start
                && marked.start < range.end
            {
                let m_start = marked.start.saturating_sub(range.start);
                let m_end = (marked.end.min(range.end)).saturating_sub(range.start);
                vec![
                    TextRun {
                        len: m_start,
                        ..base_run.clone()
                    },
                    TextRun {
                        len: m_end.saturating_sub(m_start),
                        underline: Some(UnderlineStyle {
                            color: Some(base_run.color),
                            thickness: px(1.0),
                            wavy: false,
                        }),
                        ..base_run.clone()
                    },
                    TextRun {
                        len: slice.len().saturating_sub(m_end),
                        ..base_run
                    },
                ]
                .into_iter()
                .filter(|r| r.len > 0)
                .collect()
            } else {
                vec![base_run]
            };

            let shaped = window
                .text_system()
                .shape_line(slice, font_size, &runs, None);
            let y_top = bounds.top() + line_height * line_idx as f32;

            if !selected_range.is_empty()
                && selected_range.end > range.start
                && selected_range.start < range.end
            {
                let s0 = selected_range.start.max(range.start) - range.start;
                let s1 = selected_range.end.min(range.end) - range.start;
                selections.push(fill(
                    Bounds::from_corners(
                        point(bounds.left() + shaped.x_for_index(s0), y_top),
                        point(bounds.left() + shaped.x_for_index(s1), y_top + line_height),
                    ),
                    rgba(0x2D6A6238),
                ));
            } else if selected_range.is_empty()
                && cursor_quad.is_none()
                && cursor >= range.start
                && cursor <= range.end
            {
                let rel = (cursor - range.start).min(shaped.text.len());
                let cx_pos = shaped.x_for_index(rel);
                cursor_quad = Some(fill(
                    Bounds::new(
                        point(bounds.left() + cx_pos, y_top),
                        size(px(1.5), line_height),
                    ),
                    theme.accent_hsla(),
                ));
            }

            lines.push(VisualLineMeta {
                byte_range: range,
                shaped,
            });
        }

        PrepaintState {
            lines,
            line_height,
            cursor: cursor_quad,
            selections,
        }
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let focus_handle = self.input.read(cx).focus_handle.clone();
        window.handle_input(
            &focus_handle,
            ElementInputHandler::new(bounds, self.input.clone()),
            cx,
        );
        for sel in prepaint.selections.drain(..) {
            window.paint_quad(sel);
        }
        let lh = prepaint.line_height;
        for (idx, meta) in prepaint.lines.iter().enumerate() {
            let origin = point(bounds.left(), bounds.top() + lh * idx as f32);
            let _ = meta.shaped.paint(
                origin,
                lh,
                gpui::TextAlign::Left,
                None,
                window,
                cx,
            );
        }
        if focus_handle.is_focused(window)
            && let Some(c) = prepaint.cursor.take()
        {
            window.paint_quad(c);
        }
        let saved_lines = std::mem::take(&mut prepaint.lines);
        self.input.update(cx, |input, _| {
            input.last_lines = saved_lines;
            input.last_line_height = lh;
            input.last_bounds = Some(bounds);
        });
    }
}

impl Render for TextInput {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let focused = self.focus_handle.is_focused(window);
        let border_color = if focused {
            self.theme.accent
        } else {
            self.theme.border_subtle
        };

        let style_id = self.theme.style_id;
        let base = div()
            .w_full()
            .px(px(if style_id == "material1" { 4.0 } else { 12.0 }))
            .py(px(8.0))
            .rounded(px(match style_id {
                "material1" => 0.0,
                "material2" => 6.0,
                "material3" => 10.0,
                _ => self.theme.control_radius.min(10.0),
            }))
            .bg(match style_id {
                "material1" => gpui::rgba(0),
                "material2" => self.theme.bg_surface,
                _ => self.theme.bg_subtle,
            })
            .border_1()
            .border_color(border_color)
            .when(style_id == "material1" || style_id == "material3", |el| {
                el.border_0().border_b_1().border_color(border_color)
            })
            .when(style_id == "material2" && focused, |el| {
                el.border_2().border_color(self.theme.accent)
            })
            .text_sm()
            .text_color(self.theme.text_primary)
            .key_context("JiTextInput")
            .track_focus(&self.focus_handle)
            .cursor(CursorStyle::IBeam)
            .on_action(cx.listener(Self::backspace))
            .on_action(cx.listener(Self::delete))
            .on_action(cx.listener(Self::left))
            .on_action(cx.listener(Self::right))
            .on_action(cx.listener(Self::up))
            .on_action(cx.listener(Self::down))
            .on_action(cx.listener(Self::select_left))
            .on_action(cx.listener(Self::select_right))
            .on_action(cx.listener(Self::select_all))
            .on_action(cx.listener(Self::home))
            .on_action(cx.listener(Self::end))
            .on_action(cx.listener(Self::paste))
            .on_action(cx.listener(Self::cut))
            .on_action(cx.listener(Self::copy))
            .on_action(cx.listener(Self::newline))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::on_mouse_down))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_move(cx.listener(Self::on_mouse_move));

        if self.is_multiline {
            base.max_h(px(220.0))
                .id("multiline-input-scroll")
                .overflow_y_scroll()
                .child(TextElement {
                    input: cx.entity().clone(),
                })
                .into_any_element()
        } else {
            base.overflow_x_hidden()
                .child(TextElement {
                    input: cx.entity().clone(),
                })
                .into_any_element()
        }
    }
}
