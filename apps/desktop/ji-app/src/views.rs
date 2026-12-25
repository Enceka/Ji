use gpui::{
    AnyElement, Context, Div, ElementId, Focusable, FontWeight, SharedString, Window, div, img,
    WindowBackgroundAppearance, linear_color_stop, linear_gradient, prelude::*, px, rgb, rgba,
};
use ji_core::{
    AiProviderPreset, ComparisonMode, GeocodingProvider, MIN_SAMPLE_FOR_INSIGHTS,
    MergedWeatherView, PresetCity, ReminderStrategy, ReportPeriodType, analyze_cross_topic_links,
    analyze_local_correlations, build_comparison_digest, build_month_summary,
    build_quarter_summary, build_year_summary, format_local_date_key, format_local_time_hm,
    slice_entries_for_period,
};

use crate::app::{JiDesktopApp, MainTab, ReviewPeriod, SettingsSubPage};
use crate::theme::JiTheme;

const EMOJI_PRESETS: &[&str] = &["🌬️", "🌙", "🤕", "🍽️", "🏃", "💤", "☕", "📝"];

impl Render for JiDesktopApp {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = self.theme;
        if self.needs_onboarding {
            return self.render_onboarding(t, cx);
        }
        let active_tab = self.active_tab;

        let sidebar = self.render_sidebar(t, active_tab, cx);
        let content = match active_tab {
            MainTab::Record => self.render_record_tab(t, cx),
            MainTab::Review => self.render_review_tab(t, cx),
            MainTab::Insights => self.render_insights_tab(t, cx),
            MainTab::Settings => self.render_settings_tab(t, cx),
        };

        let status_banner = self.status_message.as_ref().map(|(msg, is_err)| {
            let bg = if *is_err { t.warm_bg } else { t.accent_soft };
            let fg = if *is_err { t.danger } else { t.accent_text };
            let border = if *is_err { t.warm_border } else { t.border_subtle };
            div()
                .mb(px(16.0))
                .px(px(14.0))
                .py(px(10.0))
                .rounded(px(t.control_radius.min(12.0)))
                .bg(bg)
                .border_1()
                .border_color(border)
                .flex()
                .items_center()
                .justify_between()
                .child(div().text_sm().text_color(fg).child(msg.clone()))
                .child(
                    div()
                        .id("dismiss-status")
                        .text_xs()
                        .text_color(t.text_tertiary)
                        .cursor_pointer()
                        .child("关闭")
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.status_message = None;
                            cx.notify();
                        })),
                )
        });

        div()
            .size_full()
            .flex()
            .flex_row()
            .when(t.window_appearance() == WindowBackgroundAppearance::Opaque, |root| {
                root.bg(t.bg_app)
            })
            .text_color(t.text_primary)
            .track_focus(&self.focus_handle)
            .on_action(cx.listener(Self::on_tab_record))
            .on_action(cx.listener(Self::on_tab_review))
            .on_action(cx.listener(Self::on_tab_insights))
            .on_action(cx.listener(Self::on_tab_settings))
            .on_action(cx.listener(Self::on_quick_record))
            .on_action(cx.listener(Self::on_submit_record))
            .on_action(cx.listener(Self::on_quit))
            .child(sidebar)
            .child(
                div()
                    .id("main-scroll")
                    .when_some(t.page_gradient, |page, gradient| page.bg(gradient))
                    .flex_1()
                    .h_full()
                    .overflow_y_scroll()
                    .px(px(32.0))
                    .py(px(28.0))
                    .child(
                        div()
                            .w_full()
                            .max_w(px(760.0))
                            .mx_auto()
                            .flex()
                            .flex_col()
                            .children(status_banner)
                            .child(content),
                    ),
            )
    }
}

impl JiDesktopApp {
    fn render_onboarding(&self, t: JiTheme, cx: &mut Context<Self>) -> Div {
        let icon_choices = ["📝", "✦", "☀️", "🌙", "☕", "🌿", "🏃", "⭐"];
        let mut icon_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
        for em in icon_choices {
            let em_str = em.to_string();
            let active = self.onboarding_icon == em;
            icon_row = icon_row.child(self.pill_btn(
                format!("ob-icon-{em}"),
                em,
                active,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.onboarding_icon = em_str.clone();
                    cx.notify();
                }),
            ));
        }

        let mode_row = div()
            .flex()
            .flex_row()
            .gap(px(8.0))
            .child(self.pill_btn(
                "ob-mode-count",
                "仅记次数",
                !self.onboarding_quantified,
                t,
                cx.listener(|this, _, _, cx| {
                    this.onboarding_quantified = false;
                    cx.notify();
                }),
            ))
            .child(self.pill_btn(
                "ob-mode-scale",
                "1–5 级程度",
                self.onboarding_quantified,
                t,
                cx.listener(|this, _, _, cx| {
                    this.onboarding_quantified = true;
                    cx.notify();
                }),
            ));

        div()
            .size_full()
            .when(t.window_appearance() == WindowBackgroundAppearance::Opaque, |root| {
                root.bg(t.bg_app)
            })
            .when_some(t.page_gradient, |root, gradient| root.bg(gradient))
            .text_color(t.text_primary)
            .track_focus(&self.focus_handle)
            .on_action(cx.listener(Self::on_quit))
            .flex()
            .items_center()
            .justify_center()
            .p(px(28.0))
            .child(
                div()
                    .w_full()
                    .max_w(px(460.0))
                    .flex()
                    .flex_col()
                    .gap(px(14.0))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .items_center()
                            .gap(px(6.0))
                            .child(
                                div()
                                    .w(px(48.0))
                                    .h(px(48.0))
                                    .rounded(px(14.0))
                                    .bg(t.accent)
                                    .text_color(t.on_accent)
                                    .text_xl()
                                    .font_weight(FontWeight::BOLD)
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child("记"),
                            )
                            .child(
                                div()
                                    .text_xl()
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(t.text_primary)
                                    .child("想记点什么？"),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(t.text_tertiary)
                                    .child("选一件常做的事，给它起个名字。"),
                            ),
                    )
                    .child(
                        div()
                            .text_sm()
                            .text_color(t.text_secondary)
                            .text_center()
                            .child("记录时可附上天气，月底再回看规律。"),
                    )
                    .child(
                        self.card(t)
                            .gap(px(10.0))
                            .child(self.field_label(t, "事件名称"))
                            .child(self.onboarding_name_input.clone())
                            .child(self.field_label(t, "图标"))
                            .child(icon_row)
                            .child(self.field_label(t, "记录方式"))
                            .child(mode_row)
                            .child(self.field_label(t, "常用标签（选填）"))
                            .child(self.onboarding_tags_input.clone())
                            .child(
                                div()
                                    .pt(px(4.0))
                                    .flex()
                                    .flex_row()
                                    .justify_end()
                                    .gap(px(10.0))
                                    .child(self.secondary_btn(
                                        "ob-skip-btn",
                                        "先逛逛",
                                        t,
                                        cx.listener(|this, _, _, cx| {
                                            this.complete_onboarding(cx);
                                        }),
                                    ))
                                    .child(self.primary_btn(
                                        "ob-create-btn",
                                        "创建并开始",
                                        t,
                                        cx.listener(|this, _, _, cx| {
                                            this.submit_onboarding_topic(cx);
                                        }),
                                    )),
                            ),
                    ),
            )
    }

    fn render_sidebar(
        &self,
        t: JiTheme,
        active_tab: MainTab,
        cx: &mut Context<Self>,
    ) -> Div {
        let nav_items = [
            (MainTab::Record, "记录", "⌘1"),
            (MainTab::Review, "回顾", "⌘2"),
            (MainTab::Insights, "洞察", "⌘3"),
            (MainTab::Settings, "设置", "⌘4"),
        ];

        let is_md1 = t.style_id == "material1";
        let is_md2 = t.style_id == "material2";
        let is_md3 = t.style_id == "material3";

        let mut nav_list = div().flex().flex_col().gap(px(4.0));
        for (tab, label, shortcut) in nav_items {
            let active = active_tab == tab;
            nav_list = nav_list.child(
                div()
                    .id(SharedString::from(format!("nav-{label}")))
                    .px(px(14.0))
                    .py(px(10.0))
                    .rounded(px(t.control_radius.min(12.0)))
                    .when(is_md2 || is_md3, |item| item.rounded_full())
                    .cursor_pointer()
                    .bg(if active {
                        t.accent_soft
                    } else if is_md3 {
                        rgba(0)
                    } else {
                        t.bg_surface
                    })
                    .when(t.style_id == "glass", |item| {
                        let pill = item.rounded_full();
                        if active {
                            let top = if t.is_dark {
                                t.accent_soft.blend(rgba(0xFFFFFF26)).opacity(0.84)
                            } else {
                                rgba(0xFFFFFFD9)
                            };
                            pill.bg(linear_gradient(
                                180.0,
                                linear_color_stop(top, 0.0),
                                linear_color_stop(t.accent_soft.opacity(0.72), 1.0),
                            ))
                            .border_1()
                            .border_color(t.glass_rim)
                            .shadow_sm()
                        } else {
                            pill.bg(rgba(0))
                        }
                    })
                    .hover(move |s| {
                        if active {
                            s.bg(t.accent_soft)
                        } else {
                            s.bg(t.bg_subtle)
                        }
                    })
                    .text_color(if active {
                        if is_md1 || is_md2 {
                            t.accent
                        } else {
                            t.accent_text
                        }
                    } else {
                        t.text_secondary
                    })
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_sm()
                            .font_weight(if active {
                                FontWeight::SEMIBOLD
                            } else {
                                FontWeight::NORMAL
                            })
                            .child(label),
                    )
                    .child(div().text_xs().text_color(t.text_tertiary).child(shortcut))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.active_tab = tab;
                        if tab == MainTab::Settings {
                            this.settings_page = SettingsSubPage::Root;
                        }
                        cx.notify();
                    })),
            );
        }

        let brand_header = if is_md1 {
            div()
                .mx(px(-16.0))
                .mt(px(-24.0))
                .px(px(22.0))
                .py(px(18.0))
                .bg(t.accent)
                .shadow_sm()
                .flex()
                .items_baseline()
                .gap(px(8.0))
                .child(
                    div()
                        .text_2xl()
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.on_accent)
                        .child("记"),
                )
                .child(
                    div()
                        .text_xs()
                        .text_color(t.on_accent.opacity(0.82))
                        .child(format!("{} 条记录", self.entries.len())),
                )
        } else {
            div()
                .px(px(10.0))
                .flex()
                .items_baseline()
                .gap(px(8.0))
                .child(
                    div()
                        .text_2xl()
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.accent)
                        .child("记"),
                )
                .child(
                    div()
                        .text_xs()
                        .text_color(t.text_tertiary)
                        .child(format!("{} 条记录", self.entries.len())),
                )
        };

        let quick_record_btn = div()
            .id("sidebar-quick-record")
            .px(px(12.0))
            .py(px(8.0))
            .rounded(px(if is_md1 {
                2.0
            } else if is_md2 {
                999.0
            } else if is_md3 {
                14.0
            } else {
                8.0
            }))
            .bg(if is_md1 || is_md3 {
                t.fab
            } else if is_md2 {
                t.bg_surface
            } else {
                t.accent_soft
            })
            .when(is_md2, |btn| btn.border_1().border_color(t.border_subtle).shadow_sm())
            .when(is_md1 || is_md3, |btn| btn.shadow_sm())
            .text_xs()
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(if is_md1 || is_md3 {
                t.on_fab
            } else if is_md2 {
                t.accent
            } else {
                t.accent_text
            })
            .cursor_pointer()
            .flex()
            .items_center()
            .justify_between()
            .child("＋ 快速记录")
            .child(
                div()
                    .text_xs()
                    .text_color(if is_md1 || is_md3 {
                        t.on_fab.opacity(0.78)
                    } else {
                        t.text_tertiary
                    })
                    .child("⌘N"),
            )
            .on_click(cx.listener(|this, _, window, cx| {
                this.active_tab = MainTab::Record;
                this.record_backfill_days = 0;
                let fh = this.note_input.read(cx).focus_handle(cx);
                window.focus(&fh, cx);
                cx.notify();
            }));

        div()
            .w(px(206.0))
            .h_full()
            .bg(t.bg_surface)
            .border_r_1()
            .border_color(t.border_subtle)
            .when(is_md1, |bar| bar.border_0().shadow_md())
            .when(is_md3, |bar| bar.border_0())
            .when_some(t.glass_sidebar_bg, |bar, bg| {
                bar.bg(bg).border_color(t.glass_rim)
            })
            .px(px(16.0))
            .py(px(24.0))
            .flex()
            .flex_col()
            .justify_between()
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(20.0))
                    .child(brand_header)
                    .child(nav_list),
            )
            .child(
                div()
                    .pt(px(16.0))
                    .border_t_1()
                    .border_color(t.border_subtle)
                    .flex()
                    .flex_col()
                    .gap(px(8.0))
                    .child(quick_record_btn)
                    .child(
                        div()
                            .px(px(8.0))
                            .text_xs()
                            .text_color(t.text_secondary)
                            .child(format!("📍 {}", self.default_city.label)),
                    )
                    .child(
                        div()
                            .id("sidebar-theme-toggle")
                            .px(px(10.0))
                            .py(px(7.0))
                            .rounded(px(8.0))
                            .bg(t.bg_subtle)
                            .text_xs()
                            .text_color(t.text_secondary)
                            .cursor_pointer()
                            .child(if t.is_dark {
                                "切换浅色"
                            } else {
                                "切换深色"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                let next = !this.theme.is_dark;
                                this.set_theme_dark(next, cx);
                            })),
                    ),
            )
    }

    fn render_topic_icon(&self, icon: &str, size_px: f32) -> AnyElement {
        if let Some(cached) = self.icon_image_cache.get(icon) {
            img(cached.clone())
                .w(px(size_px))
                .h(px(size_px))
                .rounded(px(size_px * 0.25))
                .into_any_element()
        } else {
            div()
                .text_size(px(size_px * 0.85))
                .child(if icon.starts_with("data:image/") {
                    "🖼️".to_string()
                } else {
                    icon.to_string()
                })
                .into_any_element()
        }
    }

    fn render_topic_bar(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let topics = self.active_topics();
        let layout = t.topic_layout;
        let tiles = layout == "mosaic";
        let row = div().w_full().gap(px(8.0));
        let mut row = match layout {
            "list" => row
                .flex()
                .flex_col()
                .gap(px(1.0))
                .rounded(px(2.0))
                .overflow_hidden()
                .bg(t.border_subtle)
                .shadow_md(),
            "carousel" => row.flex().flex_row(),
            "wrap" => row.flex().flex_wrap(),
            "deck" => row.grid().grid_cols(topics.len().clamp(1, 3) as u16),
            "mosaic" => row.grid().grid_cols(2).gap(px(5.0)),
            _ => row.grid().grid_cols(2),
        }
        .id("topic-choices");
        if layout == "carousel" {
            row = row.overflow_x_scroll();
        }

        for (index, topic) in topics.iter().enumerate() {
            let selected = topic.id == self.active_topic_id;
            let tid = topic.id.clone();
            let wide = tiles && (index % 3 == 0 || index + 1 == topics.len() && index % 3 == 1);
            let button = div()
                .id(ElementId::Name(SharedString::from(format!("topic-{tid}"))))
                .min_w(px(0.0))
                .px(px(14.0))
                .py(px(9.0))
                .rounded(px(t.card_radius))
                .cursor_pointer()
                .bg(match (layout, selected) {
                    ("mosaic", _) => JiTheme::tile_color(index),
                    (_, true) => t.accent,
                    ("wrap", false) => t.accent_soft,
                    _ => t.bg_surface,
                })
                .border_2()
                .border_color(match (tiles, selected) {
                    (true, true) => t.text_primary,
                    (false, true) => t.accent,
                    _ => t.border_subtle,
                })
                .text_sm()
                .text_color(match (tiles, selected) {
                    (true, _) => rgb(0xFFFFFF),
                    (_, true) => t.on_accent,
                    _ => t.text_primary,
                })
                .flex()
                .items_center()
                .gap(px(8.0));
            let button = match layout {
                "list" => button.rounded(px(0.0)).border_0(),
                "carousel" => button
                    .flex_none()
                    .w(px(160.0))
                    .h(px(102.0))
                    .when(!selected, |b| b.border_1().border_color(t.border_subtle))
                    .flex_col()
                    .items_start()
                    .justify_between(),
                "wrap" => button
                    .rounded(px(16.0))
                    .border_0()
                    .max_w_full(),
                "deck" => button
                    .flex_col()
                    .border_0()
                    .bg(rgba(0))
                    .text_color(if selected { t.accent_text } else { t.text_primary })
                    .hover(move |el| el.bg(t.bg_surface.opacity(0.38))),
                "mosaic" => button.flex_col().items_start().p(px(16.0))
                    .when(wide, |tile| tile.col_span_full().text_xl()),
                _ => button,
            };
            let size = match layout {
                "deck" | "carousel" | "mosaic" => 28.0,
                _ => 18.0,
            };
            let mut icon = self.render_topic_icon(&topic.icon, size);
            if layout == "deck" {
                let top_shine = if t.is_dark {
                    rgba(0xFFFFFF66)
                } else {
                    rgba(0xFFFFFFF5)
                };
                let body_tint = if selected {
                    t.accent_soft.opacity(if t.is_dark { 0.68 } else { 0.72 })
                } else {
                    t.bg_surface.opacity(if t.is_dark { 0.34 } else { 0.38 })
                };
                icon = div()
                    .size(px(58.0))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .bg(linear_gradient(
                        145.0,
                        linear_color_stop(top_shine, 0.0),
                        linear_color_stop(body_tint, 1.0),
                    ))
                    .border_2()
                    .border_color(if selected { t.accent } else { t.glass_rim })
                    .shadow_md()
                    .child(icon)
                    .into_any_element();
            }
            row = row.child(
                button
                    .child(icon)
                    .child(div().min_w(px(0.0)).max_w_full().truncate().child(topic.name.clone()))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select_topic(tid.clone(), cx);
                    })),
            );
        }
        row.into_any_element()
    }

    // ==================== TAB 1: RECORD ====================

    fn render_record_tab(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let topic = self.current_topic().cloned();
        let entries = self.entries_for_current_topic();

        let title = if t.style_id == "glass" {
            use chrono::{Datelike, Local};
            let today = Local::now();
            let day = today.weekday().num_days_from_monday() as usize;
            let weekday = ["一", "二", "三", "四", "五", "六", "日"][day];
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(div().text_3xl().font_weight(FontWeight::LIGHT)
                    .child(format!("{}月{}日", today.month(), today.day())))
                .child(div().text_sm().text_color(t.text_secondary).child(format!("星期{weekday}")))
        } else {
            self.page_title(t, "记录")
        };
        let mut page = div()
            .flex()
            .flex_col()
            .gap(px(18.0))
            .child(title);

        // Yesterday gentle backfill reminder banner
        if let Some((ref y_topic, ref y_key)) = self.yesterday_prompt {
            let y_tid = y_topic.id.clone();
            let y_name = y_topic.name.clone();
            page = page.child(
                div()
                    .px(px(16.0))
                    .py(px(12.0))
                    .rounded(px(t.control_radius.min(12.0)))
                    .bg(t.warm_bg)
                    .border_1()
                    .border_color(t.warm_border)
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_sm()
                            .text_color(t.warm_text)
                            .child(format!("昨天（{y_key}）未记录「{y_name}」，需要补记吗？")),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(8.0))
                            .child(self.primary_btn(
                                "yesterday-backfill-go",
                                "补记昨天",
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    this.active_topic_id = y_tid.clone();
                                    this.record_backfill_days = 1;
                                    this.set_status("已切换为补记昨天，填好后点「记一笔」即可", false, cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                "yesterday-backfill-dismiss",
                                "忽略",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.dismiss_yesterday_prompt(cx);
                                }),
                            )),
                    ),
            );
        }

        page = page.child(self.render_topic_bar(t, cx));

        if let Some(ref topic) = topic {
            let sev_labels = self.severity_labels_for(topic);
            let mut card = self.card(t).gap(px(14.0));

            // Backfill selector (including custom date)
            let backfill_opts = [
                (0i64, "刚刚发生"),
                (1, "昨天补记"),
                (2, "前天补记"),
                (-1, "指定日期"),
            ];
            let mut bf_row = div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .text_xs()
                        .text_color(t.text_secondary)
                        .mr(px(4.0))
                        .child("时间"),
                );
            for (days, label) in backfill_opts {
                let active = self.record_backfill_days == days;
                bf_row = bf_row.child(self.pill_btn(
                    format!("bf-{days}"),
                    label,
                    active,
                    t,
                    cx.listener(move |this, _, _, cx| {
                        this.record_backfill_days = days;
                        cx.notify();
                    }),
                ));
            }
            card = card.child(bf_row);
            if self.record_backfill_days == -1 {
                card = card.child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(div().text_xs().text_color(t.text_secondary).child("发生日期"))
                        .child(div().w(px(180.0)).child(self.record_custom_date_input.clone()))
                        .child(
                            div()
                                .text_xs()
                                .text_color(t.text_tertiary)
                                .child("按 YYYY-MM-DD 格式填写，将自动补采当日历史天气"),
                        ),
                );
            }

            // Severity selector (only if quantifiable: severity_scale > 1)
            if topic.severity_scale > 1 {
                let mut sev_row = div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .gap(px(8.0))
                    .child(
                        div()
                            .text_xs()
                            .text_color(t.text_secondary)
                            .mr(px(4.0))
                            .child("程度"),
                    );
                for level in 1..=topic.severity_scale.clamp(2, 5) {
                    let active = self.record_severity == level;
                    let name = sev_labels
                        .get((level - 1) as usize)
                        .cloned()
                        .unwrap_or_else(|| format!("{level} 级"));
                    let bg = if active {
                        t.severity_color(level)
                    } else {
                        t.bg_subtle
                    };
                    let fg = if active && level >= 4 {
                        rgb(0xFFFFFF)
                    } else {
                        t.text_primary
                    };
                    sev_row = sev_row.child(
                        div()
                            .id(SharedString::from(format!("sev-{level}")))
                            .px(px(12.0))
                            .py(px(6.0))
                            .rounded(px(t.control_radius))
                            .cursor_pointer()
                            .bg(bg)
                            .border_1()
                            .border_color(if active { t.accent } else { t.border_subtle })
                            .text_xs()
                            .font_weight(if active {
                                FontWeight::SEMIBOLD
                            } else {
                                FontWeight::NORMAL
                            })
                            .text_color(fg)
                            .child(format!("{level} · {name}"))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.record_severity = level;
                                cx.notify();
                            })),
                    );
                }
                card = card.child(sev_row);
            }

            // Quick tags
            if !topic.quick_tags.is_empty() {
                let mut tags_row = div().flex().flex_row().flex_wrap().gap(px(8.0));
                for tag in &topic.quick_tags {
                    let active = self.record_selected_tags.contains(tag);
                    let tag_clone = tag.clone();
                    tags_row = tags_row.child(self.pill_btn(
                        format!("qtag-{tag}"),
                        tag.clone(),
                        active,
                        t,
                        cx.listener(move |this, _, _, cx| {
                            if !this.record_selected_tags.remove(&tag_clone) {
                                this.record_selected_tags.insert(tag_clone.clone());
                            }
                            cx.notify();
                        }),
                    ));
                }
                card = card.child(tags_row);
            }

            // Note input + submit row
            card = card.child(self.note_input.clone()).child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_xs()
                            .text_color(t.text_tertiary)
                            .child(format!("自动关联 {} 天气与空气质量", self.default_city.label)),
                    )
                    .child(self.primary_btn(
                        "submit-record",
                        "记一笔（⌘↵）",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.submit_record(cx);
                        }),
                    )),
            );

            page = page.child(card);
        } else {
            page = page.child(
                self.card(t)
                    .gap(px(10.0))
                    .items_center()
                    .py(px(28.0))
                    .child(
                        div()
                            .text_base()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(t.text_primary)
                            .child("还没有常用事件"),
                    )
                    .child(self.primary_btn(
                        "empty-create-first-topic",
                        "＋ 新建第一个事件",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.active_tab = MainTab::Settings;
                            this.settings_page = SettingsSubPage::Topics;
                            this.start_new_topic_form(cx);
                            cx.notify();
                        }),
                    )),
            );
        }

        // Recent entries timeline
        if !entries.is_empty() {
            let mut list_section = div()
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(self.section_heading(t, format!("最近记录（{}）", entries.len())));
            let sev_labels = topic
                .as_ref()
                .map(|tp| self.severity_labels_for(tp))
                .unwrap_or_default();
            let is_quantified = topic.as_ref().is_some_and(|tp| tp.severity_scale > 1);

            for item in entries.iter().take(40) {
                let date_str = format_local_date_key(item.entry.occurred_at);
                let time_str = format_local_time_hm(item.entry.occurred_at);
                let weather = MergedWeatherView::merge(&item.contexts);
                let weather_str = match weather {
                    Some(w) => {
                        let mut parts = Vec::new();
                        if let Some(loc) = w.location_label {
                            parts.push(loc);
                        }
                        if let Some(wt) = w.weather_text {
                            parts.push(wt);
                        }
                        if let Some(tc) = w.temperature_c {
                            parts.push(format!("{:.0}°C", tc));
                        }
                        if let Some(h) = w.humidity_pct {
                            parts.push(format!("湿 {:.0}%", h));
                        }
                        if let Some(p) = w.pm25 {
                            parts.push(format!("PM2.5 {:.0}", p));
                        }
                        if let Some(pd) = w.pressure_delta_24h_hpa.filter(|v| v.abs() >= 4.0) {
                            parts.push(format!("气压 {}{:.1}hPa", if pd > 0.0 { "+" } else { "" }, pd));
                        }
                        if let Some(ac) = w.allergy_category {
                            parts.push(format!("过敏 {ac}"));
                        }
                        if let Some(p10) = w.pm10.filter(|v| *v > 80.0) {
                            parts.push(format!("PM10 {:.0}", p10));
                        }
                        if let Some(dust) = w.dust.filter(|v| *v >= 50.0) {
                            parts.push(format!("扬沙 {:.0}", dust));
                        }
                        if let Some(uv) = w.uv_index.filter(|v| *v >= 5.0) {
                            parts.push(format!("紫外线 {:.1}", uv));
                        }
                        if let Some(sl) = w.sleep_hours {
                            parts.push(format!("睡眠 {:.1}h", sl));
                        }
                        if let Some(st) = w.steps {
                            parts.push(format!("步数 {st}"));
                        }
                        if let Some(hr) = w.resting_hr {
                            parts.push(format!("心率 {hr}"));
                        }
                        if parts.is_empty() {
                            "已记录环境".to_string()
                        } else {
                            parts.join(" · ")
                        }
                    }
                    None => match item.entry.enrichment_status {
                        ji_core::EnrichmentStatus::Pending => "正在获取天气…".to_string(),
                        _ => "暂无天气".to_string(),
                    },
                };

                let entry_id = item.entry.id.clone();
                let entry_id_weather = item.entry.id.clone();
                let item_for_edit = item.clone();
                let is_editing = self.editing_entry_id.as_deref() == Some(item.entry.id.as_str());
                let is_enriching = self.enriching_entry_ids.contains(&item.entry.id);

                if is_editing {
                    let mut edit_card = self
                        .card(t)
                        .gap(px(10.0))
                        .border_color(t.accent)
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .justify_between()
                                .child(self.section_heading(t, "编辑记录"))
                                .child(self.secondary_btn(
                                    format!("cancel-edit-{}", item.entry.id),
                                    "取消",
                                    t,
                                    cx.listener(|this, _, _, cx| {
                                        this.cancel_edit_entry(cx);
                                    }),
                                )),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(10.0))
                                .child(self.field_label(t, "日期"))
                                .child(div().w(px(160.0)).child(self.edit_date_input.clone())),
                        );

                    if is_quantified {
                        let max_scale = topic.as_ref().map(|tp| tp.severity_scale).unwrap_or(5).clamp(2, 5);
                        let mut sev_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
                        for level in 1..=max_scale {
                            let active = self.edit_severity == level;
                            let sname = sev_labels
                                .get((level - 1) as usize)
                                .cloned()
                                .unwrap_or_else(|| format!("{level}级"));
                            sev_row = sev_row.child(self.pill_btn(
                                format!("edit-sev-{level}"),
                                format!("{level} · {sname}"),
                                active,
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    this.edit_severity = level;
                                    cx.notify();
                                }),
                            ));
                        }
                        edit_card = edit_card.child(sev_row);
                    }

                    if let Some(ref tp) = topic
                        && !tp.quick_tags.is_empty()
                    {
                        let mut trow = div().flex().flex_row().flex_wrap().gap(px(6.0));
                        for tg in &tp.quick_tags {
                            let active = self.edit_selected_tags.contains(tg);
                            let tg_c = tg.clone();
                            trow = trow.child(self.pill_btn(
                                format!("edit-tag-{tg}"),
                                tg.clone(),
                                active,
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    if !this.edit_selected_tags.remove(&tg_c) {
                                        this.edit_selected_tags.insert(tg_c.clone());
                                    }
                                    cx.notify();
                                }),
                            ));
                        }
                        edit_card = edit_card.child(trow);
                    }

                    edit_card = edit_card.child(self.edit_note_input.clone()).child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(8.0))
                            .child(self.primary_btn(
                                format!("save-edit-{}", item.entry.id),
                                "保存修改",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.save_edit_entry(false, cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                format!("save-refetch-{}", item.entry.id),
                                "保存并更新天气",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.save_edit_entry(true, cx);
                                }),
                            )),
                    );
                    list_section = list_section.child(edit_card);
                    continue;
                }

                let header = div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(
                                div()
                                    .text_sm()
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(format!("{date_str}  {time_str}")),
                            )
                            .when(item.entry.is_backfill, |el| {
                                el.child(
                                    div()
                                        .px(px(7.0))
                                        .py(px(2.0))
                                        .rounded(px(6.0))
                                        .bg(t.warm_bg)
                                        .text_xs()
                                        .text_color(t.warm_text)
                                        .child("补记"),
                                )
                            })
                            .when(is_quantified, |el| {
                                let sev_name = sev_labels
                                    .get((item.entry.severity - 1).max(0) as usize)
                                    .cloned()
                                    .unwrap_or_else(|| format!("{}级", item.entry.severity));
                                el.child(
                                    div()
                                        .px(px(8.0))
                                        .py(px(2.0))
                                        .rounded(px(6.0))
                                        .bg(t.severity_color(item.entry.severity))
                                        .text_xs()
                                        .text_color(if item.entry.severity >= 4 {
                                            rgb(0xFFFFFF)
                                        } else {
                                            t.text_primary
                                        })
                                        .child(sev_name),
                                )
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(12.0))
                            .child(
                                div()
                                    .id(SharedString::from(format!("refetch-entry-{}", item.entry.id)))
                                    .text_xs()
                                    .text_color(t.accent_text)
                                    .cursor_pointer()
                                    .child(if is_enriching { "采集中…" } else { "更新天气" })
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.refetch_entry_weather(entry_id_weather.clone(), cx);
                                    })),
                            )
                            .child(
                                div()
                                    .id(SharedString::from(format!("edit-entry-{}", item.entry.id)))
                                    .text_xs()
                                    .text_color(t.text_secondary)
                                    .cursor_pointer()
                                    .child("编辑")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.start_edit_entry(&item_for_edit, cx);
                                    })),
                            )
                            .child(
                                div()
                                    .id(SharedString::from(format!("del-entry-{}", item.entry.id)))
                                    .text_xs()
                                    .text_color(t.text_tertiary)
                                    .cursor_pointer()
                                    .child("删除")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.delete_entry(entry_id.clone(), cx);
                                    })),
                            ),
                    );

                let mut entry_card = div()
                    .flex()
                    .flex_col()
                    .border_t_1()
                    .border_color(t.border_subtle)
                    .py(px(12.0))
                    .gap(px(6.0))
                    .child(header);
                if !item.entry.tags.is_empty() {
                    let mut trow = div().flex().flex_row().flex_wrap().gap(px(6.0));
                    for tg in &item.entry.tags {
                        trow = trow.child(
                            div()
                                .text_xs()
                                .text_color(t.text_secondary)
                                .child(tg.clone()),
                        );
                    }
                    entry_card = entry_card.child(trow);
                }
                if !item.entry.note.trim().is_empty() {
                    entry_card = entry_card.child(
                        div()
                            .text_sm()
                            .text_color(t.text_primary)
                            .child(item.entry.note.clone()),
                    );
                }
                entry_card = entry_card.child(
                    div()
                        .text_xs()
                        .text_color(t.text_tertiary)
                        .child(weather_str),
                );
                list_section = list_section.child(entry_card);
            }
            page = page.child(list_section);
        }

        page.into_any_element()
    }

    // ==================== TAB 2: REVIEW ====================

    fn render_review_tab(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let entries = self.entries_for_current_topic();
        let is_quantified = self.current_topic().is_some_and(|tp| tp.severity_scale > 1);

        let period_bar = div()
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(self.pill_btn(
                        "rev-month",
                        "月度",
                        self.review_period == ReviewPeriod::Month,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.review_period = ReviewPeriod::Month;
                            cx.notify();
                        }),
                    ))
                    .child(self.pill_btn(
                        "rev-quarter",
                        "季度",
                        self.review_period == ReviewPeriod::Quarter,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.review_period = ReviewPeriod::Quarter;
                            cx.notify();
                        }),
                    ))
                    .child(self.pill_btn(
                        "rev-year",
                        "年度",
                        self.review_period == ReviewPeriod::Year,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.review_period = ReviewPeriod::Year;
                            cx.notify();
                        }),
                    )),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(self.secondary_btn(
                        "rev-prev",
                        "上一周期",
                        t,
                        cx.listener(|this, _, _, cx| {
                            match this.review_period {
                                ReviewPeriod::Month => {
                                    if this.review_month == 1 {
                                        this.review_year -= 1;
                                        this.review_month = 12;
                                    } else {
                                        this.review_month -= 1;
                                    }
                                }
                                ReviewPeriod::Quarter => {
                                    if this.review_quarter == 1 {
                                        this.review_year -= 1;
                                        this.review_quarter = 4;
                                    } else {
                                        this.review_quarter -= 1;
                                    }
                                }
                                ReviewPeriod::Year => this.review_year -= 1,
                            }
                            cx.notify();
                        }),
                    ))
                    .child(
                        div()
                            .text_sm()
                            .font_weight(FontWeight::SEMIBOLD)
                            .px(px(6.0))
                            .child(match self.review_period {
                                ReviewPeriod::Month => {
                                    format!("{} 年 {} 月", self.review_year, self.review_month)
                                }
                                ReviewPeriod::Quarter => {
                                    format!("{} 年 Q{}", self.review_year, self.review_quarter)
                                }
                                ReviewPeriod::Year => format!("{} 年", self.review_year),
                            }),
                    )
                    .child(self.secondary_btn(
                        "rev-next",
                        "下一周期",
                        t,
                        cx.listener(|this, _, _, cx| {
                            match this.review_period {
                                ReviewPeriod::Month => {
                                    if this.review_month == 12 {
                                        this.review_year += 1;
                                        this.review_month = 1;
                                    } else {
                                        this.review_month += 1;
                                    }
                                }
                                ReviewPeriod::Quarter => {
                                    if this.review_quarter == 4 {
                                        this.review_year += 1;
                                        this.review_quarter = 1;
                                    } else {
                                        this.review_quarter += 1;
                                    }
                                }
                                ReviewPeriod::Year => this.review_year += 1,
                            }
                            cx.notify();
                        }),
                    )),
            );

        let body: AnyElement = match self.review_period {
            ReviewPeriod::Month => {
                let sum = build_month_summary(&entries, self.review_year, self.review_month, None);
                let delta_str = if sum.delta_from_prev > 0 {
                    format!("较上月 +{}", sum.delta_from_prev)
                } else if sum.delta_from_prev < 0 {
                    format!("较上月 {}", sum.delta_from_prev)
                } else {
                    "与上月持平".to_string()
                };
                let mid_kpi = if is_quantified {
                    self.kpi_card(
                        t,
                        "平均程度",
                        sum.avg_severity
                            .map(|v| format!("{v:.1}"))
                            .unwrap_or_else(|| "—".into()),
                        "按记录均值",
                    )
                } else {
                    self.kpi_card(
                        t,
                        "记录天数",
                        format!("{} 天", sum.daily_counts.len()),
                        "本月发生天数",
                    )
                };

                // 7-column calendar
                let mut cal = self.card(t).gap(px(8.0)).child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .children(["日", "一", "二", "三", "四", "五", "六"].into_iter().map(
                            |w| {
                                div()
                                    .flex_1()
                                    .text_center()
                                    .text_xs()
                                    .text_color(t.text_tertiary)
                                    .child(w)
                            },
                        )),
                );

                let total_cells = sum.first_weekday_sun0 + sum.days_in_month;
                let rows_needed = total_cells.div_ceil(7);
                for r in 0..rows_needed {
                    let mut row = div().flex().flex_row().gap(px(6.0));
                    for c in 0..7 {
                        let cell_idx = r * 7 + c;
                        if cell_idx < sum.first_weekday_sun0
                            || cell_idx >= sum.first_weekday_sun0 + sum.days_in_month
                        {
                            row = row.child(div().flex_1().h(px(40.0)));
                        } else {
                            let day = cell_idx - sum.first_weekday_sun0 + 1;
                            let max_sev = *sum.daily_max_severity.get(&day).unwrap_or(&0);
                            let count = *sum.daily_counts.get(&day).unwrap_or(&0);
                            let bg = if count > 0 {
                                if is_quantified {
                                    t.severity_color(max_sev)
                                } else {
                                    t.accent_soft
                                }
                            } else {
                                t.bg_subtle
                            };
                            let fg = if count > 0 && is_quantified && max_sev >= 4 {
                                rgb(0xFFFFFF)
                            } else {
                                t.text_primary
                            };
                            row = row.child(
                                div()
                                    .flex_1()
                                    .h(px(40.0))
                                    .rounded(px(8.0))
                                    .bg(bg)
                                    .flex()
                                    .flex_col()
                                    .items_center()
                                    .justify_center()
                                    .child(div().text_xs().text_color(fg).child(format!("{day}")))
                                    .when(count > 1, |el| {
                                        el.child(
                                            div()
                                                .text_xs()
                                                .text_color(fg)
                                                .child(format!("×{count}")),
                                        )
                                    }),
                            );
                        }
                    }
                    cal = cal.child(row);
                }

                div()
                    .flex()
                    .flex_col()
                    .gap(px(14.0))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(12.0))
                            .child(self.kpi_card(
                                t,
                                "本月记录",
                                format!("{} 次", sum.total_count),
                                delta_str,
                            ))
                            .child(mid_kpi)
                            .child(self.kpi_card(
                                t,
                                "最长无事",
                                format!("{} 天", sum.longest_clear_streak_days),
                                "连续未发生",
                            )),
                    )
                    .child(cal)
                    .into_any_element()
            }
            ReviewPeriod::Quarter => {
                let sum = build_quarter_summary(&entries, self.review_year, self.review_quarter);
                let delta_str = sum
                    .delta_pct
                    .map(|p| {
                        if p > 0 {
                            format!("环比 +{p}%")
                        } else {
                            format!("环比 {p}%")
                        }
                    })
                    .unwrap_or_else(|| "暂无上季对比".into());
                let max_m = sum.months.iter().map(|m| m.count).max().unwrap_or(1).max(1);

                let mut bars = self
                    .card(t)
                    .gap(px(10.0))
                    .child(self.section_heading(t, "逐月变化"));
                for m in &sum.months {
                    let ratio = (m.count as f32 / max_m as f32).clamp(0.04, 1.0);
                    bars = bars.child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(12.0))
                            .child(
                                div()
                                    .w(px(50.0))
                                    .text_sm()
                                    .text_color(t.text_secondary)
                                    .child(m.label.clone()),
                            )
                            .child(
                                div()
                                    .flex_1()
                                    .h(px(12.0))
                                    .rounded(px(6.0))
                                    .bg(t.bg_subtle)
                                    .child(
                                        div()
                                            .h_full()
                                            .w(gpui::relative(ratio))
                                            .rounded(px(6.0))
                                            .bg(t.accent),
                                    ),
                            )
                            .child(
                                div()
                                    .w(px(52.0))
                                    .text_right()
                                    .text_sm()
                                    .child(format!("{} 次", m.count)),
                            ),
                    );
                }

                let mut tod = self
                    .card(t)
                    .gap(px(10.0))
                    .child(self.section_heading(t, "时段分布"));
                for b in &sum.time_of_day_buckets {
                    let pct = (b.share * 100.0).round() as i32;
                    tod = tod.child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .justify_between()
                            .text_sm()
                            .child(div().text_color(t.text_secondary).child(b.label.clone()))
                            .child(div().child(format!("{} 次（{}%）", b.count, pct))),
                    );
                }

                div()
                    .flex()
                    .flex_col()
                    .gap(px(14.0))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(12.0))
                            .child(self.kpi_card(
                                t,
                                "本季记录",
                                format!("{} 次", sum.total_count),
                                delta_str,
                            ))
                            .child(self.kpi_card(
                                t,
                                "平均湿度",
                                sum.avg_humidity_pct
                                    .map(|v| format!("{v:.0}%"))
                                    .unwrap_or_else(|| "—".into()),
                                "记录日均值",
                            ))
                            .child(self.kpi_card(
                                t,
                                "高发时段",
                                sum.peak_time_label.unwrap_or_else(|| "—".into()),
                                "出现最多",
                            )),
                    )
                    .child(bars)
                    .child(tod)
                    .into_any_element()
            }
            ReviewPeriod::Year => {
                let sum = build_year_summary(&entries, self.review_year, None);
                let max_m = sum
                    .monthly_counts
                    .iter()
                    .map(|m| m.count)
                    .max()
                    .unwrap_or(1)
                    .max(1);

                // Compact 365-day heatmap (53 columns × 7 rows via flex wrap chunks)
                let mut heat_grid = div().flex().flex_row().flex_wrap().gap(px(3.0));
                for cell in &sum.heatmap_days {
                    let bg = if cell.count > 0 {
                        if is_quantified {
                            t.severity_color(cell.max_severity)
                        } else {
                            t.accent
                        }
                    } else {
                        t.bg_subtle
                    };
                    heat_grid = heat_grid.child(div().w(px(11.0)).h(px(11.0)).rounded(px(2.5)).bg(bg));
                }

                let mut month_bars = div().flex().flex_row().items_end().gap(px(6.0));
                for m in &sum.monthly_counts {
                    let h = if m.count == 0 {
                        3.0
                    } else {
                        ((m.count as f32 / max_m as f32) * 84.0).max(8.0)
                    };
                    month_bars = month_bars.child(
                        div()
                            .flex_1()
                            .flex()
                            .flex_col()
                            .items_center()
                            .justify_end()
                            .gap(px(4.0))
                            .child(
                                div()
                                    .h(px(14.0))
                                    .text_xs()
                                    .text_color(t.text_secondary)
                                    .child(if m.count > 0 {
                                        format!("{}", m.count)
                                    } else {
                                        String::new()
                                    }),
                            )
                            .child(
                                div()
                                    .w_full()
                                    .h(px(84.0))
                                    .flex()
                                    .items_end()
                                    .child(
                                        div()
                                            .w_full()
                                            .h(px(h))
                                            .rounded(px(if m.count > 0 { 4.0 } else { 1.5 }))
                                            .bg(if m.count > 0 { t.accent } else { t.bg_subtle }),
                                    ),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(t.text_tertiary)
                                    .child(format!("{}", m.month)),
                            ),
                    );
                }

                div()
                    .flex()
                    .flex_col()
                    .gap(px(14.0))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(12.0))
                            .child(self.kpi_card(
                                t,
                                "全年记录",
                                format!("{} 次", sum.total_count),
                                format!("{} 天发生", sum.active_days_count),
                            ))
                            .child(self.kpi_card(
                                t,
                                "高发月份",
                                sum.peak_month
                                    .map(|(m, _)| format!("{m} 月"))
                                    .unwrap_or_else(|| "—".into()),
                                sum.peak_month
                                    .map(|(_, c)| format!("{c} 次"))
                                    .unwrap_or_else(|| "暂无".into()),
                            ))
                            .child(self.kpi_card(
                                t,
                                "最长无事",
                                format!("{} 天", sum.longest_clear_streak_days),
                                "连续未发生",
                            )),
                    )
                    .child(
                        self.card(t)
                            .gap(px(10.0))
                            .child(self.section_heading(t, "全年日历热图"))
                            .child(heat_grid),
                    )
                    .child(
                        self.card(t)
                            .gap(px(10.0))
                            .child(self.section_heading(t, "12 个月频次分布"))
                            .child(month_bars),
                    )
                    .into_any_element()
            }
        };

        div()
            .flex()
            .flex_col()
            .gap(px(18.0))
            .child(self.page_title(t, "回顾"))
            .child(self.render_topic_bar(t, cx))
            .child(period_bar)
            .child(body)
            .into_any_element()
    }

    // ==================== TAB 3: INSIGHTS ====================

    fn render_insights_tab(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let all_topic_entries = self.entries_for_current_topic();
        let eff_compare_mode = if self.insight_period == ReportPeriodType::Year
            && self.insight_compare_mode == ComparisonMode::Mom
        {
            ComparisonMode::Yoy
        } else {
            self.insight_compare_mode
        };
        let slice = slice_entries_for_period(&all_topic_entries, self.insight_period, eff_compare_mode);
        let entries = &slice.current_entries;
        let corr = analyze_local_correlations(entries, &self.baselines);
        let cross = self
            .current_topic()
            .map(|tp| analyze_cross_topic_links(&tp.id, &self.topics, &self.entries))
            .unwrap_or_default();
        let comparison = self.current_topic().and_then(|tp| {
            let prev_key = slice.previous_key.as_ref()?;
            let cmp_label = slice.comparison_label.as_ref()?;
            Some(build_comparison_digest(
                &tp.name,
                self.insight_period,
                cmp_label,
                &slice.current_key,
                &slice.current_entries,
                prev_key,
                &slice.previous_entries,
                &self.baselines,
                &cross,
                self.insight_include_notes,
                tp.severity_scale > 1,
            ))
        });

        let topic_reports: Vec<&ji_core::AnalysisReport> = self
            .current_topic()
            .map(|tp| {
                self.reports
                    .iter()
                    .filter(|r| r.topic_id == tp.id)
                    .collect()
            })
            .unwrap_or_default();

        let mut page = div()
            .flex()
            .flex_col()
            .gap(px(18.0))
            .child(self.page_title(t, "洞察"))
            .child(self.render_topic_bar(t, cx));

        // Sample size notice
        if !corr.is_sufficient_sample {
            page = page.child(
                div()
                    .px(px(16.0))
                    .py(px(12.0))
                    .rounded(px(t.control_radius.min(12.0)))
                    .bg(t.warm_bg)
                    .border_1()
                    .border_color(t.warm_border)
                    .text_sm()
                    .text_color(t.warm_text)
                    .child(format!(
                        "当前已累计 {} 条记录（建议满 {} 条后结论更稳健，现在仍可随时生成分析）",
                        corr.sample_count, MIN_SAMPLE_FOR_INSIGHTS
                    )),
            );
        }

        // AI Insight Card
        let mut ai_card = self.card(t).gap(px(12.0)).child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(self.section_heading(t, "AI 规律总结"))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(6.0))
                        .child(self.pill_btn(
                            "ai-p-month",
                            "本月",
                            self.insight_period == ReportPeriodType::Month,
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.insight_period = ReportPeriodType::Month;
                                cx.notify();
                            }),
                        ))
                        .child(self.pill_btn(
                            "ai-p-quarter",
                            "本季",
                            self.insight_period == ReportPeriodType::Quarter,
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.insight_period = ReportPeriodType::Quarter;
                                cx.notify();
                            }),
                        ))
                        .child(self.pill_btn(
                            "ai-p-year",
                            "全年",
                            self.insight_period == ReportPeriodType::Year,
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.insight_period = ReportPeriodType::Year;
                                cx.notify();
                            }),
                        )),
                ),
        );

        // Comparison mode bar + optional dual-period comparison card
        let mut cmp_bar = div().flex().flex_row().gap(px(6.0));
        let cmp_opts: &[(&str, ComparisonMode, &str)] = if self.insight_period == ReportPeriodType::Year {
            &[("cmp-none", ComparisonMode::None, "单周期"), ("cmp-yoy", ComparisonMode::Yoy, "对比去年")]
        } else {
            &[
                ("cmp-none", ComparisonMode::None, "单周期"),
                ("cmp-mom", ComparisonMode::Mom, "环比对比"),
                ("cmp-yoy", ComparisonMode::Yoy, "同比对比"),
            ]
        };
        for (id, mode, label) in cmp_opts {
            let m = *mode;
            cmp_bar = cmp_bar.child(self.pill_btn(
                *id,
                *label,
                eff_compare_mode == m,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.insight_compare_mode = m;
                    cx.notify();
                }),
            ));
        }
        ai_card = ai_card.child(cmp_bar);

        if let Some((ref cmp_sum, _)) = comparison {
            let diff_str = if cmp_sum.entries_diff >= 0 {
                format!("+{}", cmp_sum.entries_diff)
            } else {
                format!("{}", cmp_sum.entries_diff)
            };
            let pct_str = cmp_sum
                .entries_pct
                .map(|p| if p >= 0 { format!("+{p}%") } else { format!("{p}%") })
                .unwrap_or_else(|| "上期无记录".into());
            let mut cmp_box = div()
                .p(px(12.0))
                .rounded(px(t.control_radius.min(12.0)))
                .bg(t.bg_subtle)
                .flex()
                .flex_col()
                .gap(px(8.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(div().text_xs().font_weight(FontWeight::SEMIBOLD).child("双周期对比"))
                        .child(
                            div()
                                .text_xs()
                                .text_color(t.accent_text)
                                .child(cmp_sum.comparison_label.clone()),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(10.0))
                        .child(self.kpi_card(
                            t,
                            "本期次数",
                            format!("{}", cmp_sum.current_count),
                            cmp_sum.current_period_key.clone(),
                        ))
                        .child(self.kpi_card(
                            t,
                            "对比期",
                            format!("{}", cmp_sum.previous_count),
                            cmp_sum.previous_period_key.clone(),
                        ))
                        .child(self.kpi_card(t, "次数变化", diff_str, pct_str)),
                );
            if let (Some(c_avg), Some(p_avg), Some(s_diff)) = (
                cmp_sum.current_avg_severity,
                cmp_sum.previous_avg_severity,
                cmp_sum.avg_severity_diff,
            ) {
                cmp_box = cmp_box.child(
                    div().text_xs().text_color(t.text_secondary).child(format!(
                        "平均程度：{c_avg:.1} 级 vs {p_avg:.1} 级（{}{s_diff:.1}）",
                        if s_diff >= 0.0 { "+" } else { "" }
                    )),
                );
            }
            for fc in cmp_sum.factor_changes.iter().take(3) {
                cmp_box = cmp_box.child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .text_xs()
                        .child(div().text_color(t.text_secondary).child(fc.label.clone()))
                        .child(div().text_color(t.text_tertiary).child(format!(
                            "{:.0}% vs {:.0}%（{}{}%）",
                            fc.current_share * 100.0,
                            fc.previous_share * 100.0,
                            if fc.diff_pct_points >= 0 { "+" } else { "" },
                            fc.diff_pct_points
                        ))),
                );
            }
            ai_card = ai_card.child(cmp_box);
        }

        ai_card = ai_card.child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(self.pill_btn(
                    "toggle-include-notes",
                    if self.insight_include_notes {
                        "✓ 携带备注样本"
                    } else {
                        "不携带备注样本"
                    },
                    self.insight_include_notes,
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.insight_include_notes = !this.insight_include_notes;
                        cx.notify();
                    }),
                ))
                .child(self.primary_btn(
                    "run-ai-insight",
                    if self.is_ai_loading {
                        if self.ai_thinking {
                            "思考中…"
                        } else {
                            "生成中…"
                        }
                    } else if comparison.is_some() {
                        "生成对比总结"
                    } else {
                        "生成 AI 总结"
                    },
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.run_ai_analysis(cx);
                    }),
                )),
        );

        let active_report = self
            .selected_report_id
            .as_deref()
            .and_then(|rid| topic_reports.iter().copied().find(|r| r.id == rid))
            .or_else(|| topic_reports.first().copied());

        if !topic_reports.is_empty() {
            let mut hist_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
            for rep in topic_reports.iter().take(6) {
                let rid = rep.id.clone();
                let selected = active_report.is_some_and(|a| a.id == rep.id);
                hist_row = hist_row.child(self.pill_btn(
                    format!("rep-hist-{}", rep.id),
                    format!("{} · {}", rep.period_key, format_local_date_key(rep.created_at)),
                    selected,
                    t,
                    cx.listener(move |this, _, _, cx| {
                        this.selected_report_id = Some(rid.clone());
                        cx.notify();
                    }),
                ));
            }
            ai_card = ai_card.child(hist_row);
        }

        if self.is_ai_loading {
            let mut stream_box = div()
                .p(px(14.0))
                .rounded(px(t.control_radius.min(12.0)))
                .bg(t.bg_subtle)
                .flex()
                .flex_col()
                .gap(px(6.0))
                .child(
                    div()
                        .text_xs()
                        .text_color(t.text_tertiary)
                        .child(if self.ai_thinking {
                            "模型正在思考…"
                        } else if self.ai_config.stream_enabled {
                            "正在实时接收分析内容…"
                        } else {
                            "正在等待模型返回…"
                        }),
                );
            let live = self.ai_streaming_text.as_deref().unwrap_or("");
            if live.is_empty() {
                stream_box = stream_box.child(
                    div()
                        .text_sm()
                        .text_color(t.text_tertiary)
                        .child("等待模型输出…"),
                );
            } else {
                for line in live.lines() {
                    if line.trim().is_empty() {
                        continue;
                    }
                    stream_box = stream_box.child(
                        div()
                            .text_sm()
                            .text_color(t.text_primary)
                            .child(line.replace("**", "")),
                    );
                }
            }
            ai_card = ai_card.child(stream_box);
        } else if let Some(latest) = active_report {
            let latest_clone = latest.clone();
            let mut report_box = div()
                .p(px(14.0))
                .rounded(px(t.control_radius.min(12.0)))
                .bg(t.bg_subtle)
                .flex()
                .flex_col()
                .gap(px(6.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_xs()
                                .text_color(t.text_tertiary)
                                .child(format!(
                                    "{} · {} · {}",
                                    latest.period_key,
                                    latest.model_name.as_deref().unwrap_or("AI"),
                                    format_local_date_key(latest.created_at)
                                )),
                        )
                        .child(self.secondary_btn(
                            "export-report-md",
                            "导出 Markdown",
                            t,
                            cx.listener(move |this, _, _, cx| {
                                this.export_report_markdown(&latest_clone, cx);
                            }),
                        )),
                );
            for line in latest.markdown_content.lines() {
                if line.trim().is_empty() {
                    continue;
                }
                report_box = report_box.child(
                    div()
                        .text_sm()
                        .text_color(t.text_primary)
                        .child(line.replace("**", "")),
                );
            }
            ai_card = ai_card.child(report_box);
        } else {
            ai_card = ai_card.child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("在「设置 → AI 分析」填好模型后，可一键生成脱敏摘要洞察。"),
            );
        }
        page = page.child(ai_card);

        // Risk Lift Card (Control group)
        let mut lift_card = self.card(t).gap(px(12.0)).child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(self.section_heading(
                    t,
                    format!("环境风险对比（基线 {} 天）", corr.baseline_days_count),
                ))
                .child(self.secondary_btn(
                    "sync-baseline-btn",
                    if self.is_baseline_loading {
                        "同步中…"
                    } else {
                        "同步 180 天气象基线"
                    },
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.sync_baseline(cx);
                    }),
                )),
        );

        if corr.risk_lifts.is_empty() {
            lift_card = lift_card.child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("点击右侧同步历史气象基线后，将自动对照「发生日 vs 平时」计算相对风险倍数。"),
            );
        } else {
            for r in &corr.risk_lifts {
                let rr_text = r
                    .relative_risk
                    .map(|v| format!("{v:.2}x"))
                    .unwrap_or_else(|| "—".into());
                lift_card = lift_card.child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .py(px(6.0))
                        .border_b_1()
                        .border_color(t.border_subtle)
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(2.0))
                                .child(div().text_sm().child(r.label.clone()))
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(t.text_tertiary)
                                        .child(format!(
                                            "暴露日发生率 {:.0}%（{}/{}天） · 对照 {:.0}%",
                                            r.exposed_rate * 100.0,
                                            r.exposed_event_days,
                                            r.exposed_days,
                                            r.control_rate * 100.0
                                        )),
                                ),
                        )
                        .child(
                            div()
                                .px(px(10.0))
                                .py(px(4.0))
                                .rounded(px(t.control_radius))
                                .bg(if r.highlight { t.warm_bg } else { t.bg_subtle })
                                .text_sm()
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(if r.highlight {
                                    t.warm_text
                                } else {
                                    t.text_secondary
                                })
                                .child(rr_text),
                        ),
                );
            }
        }
        page = page.child(lift_card);

        // Environment factors & top tags
        let mut factor_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "环境特征与高频标签"));
        for f in &corr.factors {
            if f.eligible_count == 0 {
                continue;
            }
            let pct = (f.share * 100.0).round() as i32;
            factor_card = factor_card.child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .text_sm()
                    .child(div().text_color(t.text_secondary).child(f.label.clone()))
                    .child(
                        div()
                            .text_color(if f.highlight {
                                t.accent_text
                            } else {
                                t.text_primary
                            })
                            .child(format!("{} / {}（{}%）", f.matched_count, f.eligible_count, pct)),
                    ),
            );
        }
        if !corr.top_tags.is_empty() {
            let mut trow = div().pt(px(6.0)).flex().flex_row().flex_wrap().gap(px(8.0));
            for tg in &corr.top_tags {
                trow = trow.child(
                    div()
                        .px(px(10.0))
                        .py(px(4.0))
                        .rounded(px(t.control_radius))
                        .bg(t.accent_soft)
                        .text_xs()
                        .text_color(t.accent_text)
                        .child(format!("{} · {}次", tg.tag, tg.count)),
                );
            }
            factor_card = factor_card.child(trow);
        }
        page = page.child(factor_card);

        // Cross-topic links
        if !cross.is_empty() {
            let mut cross_card = self
                .card(t)
                .gap(px(8.0))
                .child(self.section_heading(t, "跨事件联动"));
            for lk in &cross {
                let rr = lk
                    .relative_risk
                    .map(|v| format!("{v:.2}x"))
                    .unwrap_or_else(|| format!("{:.0}%", lk.exposed_rate * 100.0));
                cross_card = cross_card.child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .text_sm()
                        .child(div().child(format!(
                            "{} → {}（{}）",
                            lk.source_topic_name, lk.target_topic_name, lk.lag_label
                        )))
                        .child(
                            div()
                                .text_color(t.accent_text)
                                .child(format!("共现 {}/{} 天 · {}", lk.co_occurrence_days, lk.exposed_days, rr)),
                        ),
                );
            }
            page = page.child(cross_card);
        }

        page.into_any_element()
    }

    // ==================== TAB 4: SETTINGS (2-LEVEL) ====================

    fn render_settings_tab(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        match self.settings_page {
            SettingsSubPage::Root => self.render_settings_root(t, cx),
            SettingsSubPage::Topics => self.render_settings_topics(t, cx),
            SettingsSubPage::Reminder => self.render_settings_reminder(t, cx),
            SettingsSubPage::Location => self.render_settings_location(t, cx),
            SettingsSubPage::Ai => self.render_settings_ai(t, cx),
            SettingsSubPage::Sync => self.render_settings_sync(t, cx),
            SettingsSubPage::Data => self.render_settings_data(t, cx),
            SettingsSubPage::Appearance => self.render_settings_appearance(t, cx),
        }
    }

    fn settings_sub_header(
        &self,
        t: JiTheme,
        title: &'static str,
        cx: &mut Context<Self>,
    ) -> Div {
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(12.0))
            .child(self.secondary_btn(
                "settings-back",
                "← 返回设置",
                t,
                cx.listener(|this, _, _, cx| {
                    this.settings_page = SettingsSubPage::Root;
                    this.confirm_delete_topic_id = None;
                    cx.notify();
                }),
            ))
            .child(div().text_xl().font_weight(FontWeight::BOLD).child(title))
    }

    fn render_settings_root(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let reminder_desc = match &self.reminder_rule {
            Some(r) if r.enabled => {
                if r.strategy == ReminderStrategy::SameDayEvening {
                    format!("每晚 {}", r.trigger_time_hhmm)
                } else {
                    format!("次日 {}", r.trigger_time_hhmm)
                }
            }
            _ => "已关闭".to_string(),
        };

        let rows: [(SettingsSubPage, &str, String); 7] = [
            (
                SettingsSubPage::Topics,
                "事件管理",
                format!("{} 个事件 · 图标、程度与快捷标签", self.topics.len()),
            ),
            (
                SettingsSubPage::Reminder,
                "补记提醒",
                reminder_desc,
            ),
            (
                SettingsSubPage::Location,
                "常用地点与搜索源",
                format!(
                    "{} · {}",
                    self.default_city.label,
                    self.geocoding_config.provider.label()
                ),
            ),
            (
                SettingsSubPage::Ai,
                "AI 分析",
                format!(
                    "{} · 超时 {} 秒",
                    self.ai_config.model, self.ai_config.timeout_sec
                ),
            ),
            (
                SettingsSubPage::Sync,
                "多端同步",
                if self.webdav_config.endpoint_url.trim().is_empty() {
                    "未配置".into()
                } else {
                    "已配置同步地址".into()
                },
            ),
            (
                SettingsSubPage::Data,
                "数据导入与导出",
                "导出备份与表格、合并导入".into(),
            ),
            (
                SettingsSubPage::Appearance,
                "外观",
                format!("{} · {}", t.style_label, if t.is_dark { "深色" } else { "浅色" }),
            ),
        ];

        let mut list = self.card(t).p(px(6.0)).gap(px(2.0));
        for (idx, (page, title, subtitle)) in rows.into_iter().enumerate() {
            list = list.child(
                div()
                    .id(SharedString::from(format!("settings-row-{idx}")))
                    .px(px(16.0))
                    .py(px(14.0))
                    .rounded(px(10.0))
                    .cursor_pointer()
                    .hover(|s| s.bg(t.bg_subtle))
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(2.0))
                            .child(
                                div()
                                    .text_sm()
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(title),
                            )
                            .child(div().text_xs().text_color(t.text_tertiary).child(subtitle)),
                    )
                    .child(div().text_sm().text_color(t.text_tertiary).child("›"))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.settings_page = page;
                        if page == SettingsSubPage::Sync {
                            this.start_peer_discovery(cx);
                        }
                        cx.notify();
                    })),
            );
        }

        div()
            .flex()
            .flex_col()
            .gap(px(18.0))
            .child(self.page_title(t, "设置"))
            .child(list)
            .into_any_element()
    }

    fn render_settings_topics(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let mut existing_card = self
            .card(t)
            .gap(px(8.0))
            .child(self.section_heading(t, "已有事件"));

        for topic in &self.topics {
            let tid_edit = topic.id.clone();
            let tid_arch = topic.id.clone();
            let tid_del = topic.id.clone();
            let topic_clone = topic.clone();
            let confirming = self.confirm_delete_topic_id.as_deref() == Some(topic.id.as_str());
            let scale_desc = if topic.severity_scale <= 1 {
                "仅记发生".to_string()
            } else {
                format!("{} 级程度", topic.severity_scale)
            };

            existing_card = existing_card.child(
                div()
                    .py(px(8.0))
                    .border_b_1()
                    .border_color(t.border_subtle)
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(self.render_topic_icon(&topic.icon, 24.0))
                            .child(
                                div()
                                    .flex()
                                    .flex_col()
                                    .child(div().text_sm().child(format!(
                                        "{}{}",
                                        topic.name,
                                        if topic.is_archived { "（已归档）" } else { "" }
                                    )))
                                    .child(
                                        div()
                                            .text_xs()
                                            .text_color(t.text_tertiary)
                                            .child(format!(
                                                "{scale_desc} · {} 个标签",
                                                topic.quick_tags.len()
                                            )),
                                    ),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(8.0))
                            .child(self.secondary_btn(
                                format!("edit-topic-{tid_edit}"),
                                "编辑",
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    this.load_topic_into_form(&topic_clone, cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                format!("arch-topic-{tid_arch}"),
                                if topic.is_archived { "恢复" } else { "归档" },
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    this.toggle_archive_topic(tid_arch.clone(), cx);
                                }),
                            ))
                            .child(self.danger_btn(
                                format!("del-topic-{tid_del}"),
                                if confirming { "确认删除" } else { "删除" },
                                t,
                                cx.listener(move |this, _, _, cx| {
                                    if this.confirm_delete_topic_id.as_deref()
                                        == Some(tid_del.as_str())
                                    {
                                        this.delete_topic_confirmed(tid_del.clone(), cx);
                                    } else {
                                        this.confirm_delete_topic_id = Some(tid_del.clone());
                                        cx.notify();
                                    }
                                }),
                            )),
                    ),
            );
        }

        // Editor card
        let mut emoji_row = div().flex().flex_row().flex_wrap().items_center().gap(px(6.0));
        for em in EMOJI_PRESETS {
            let em_s = (*em).to_string();
            emoji_row = emoji_row.child(self.secondary_btn(
                format!("em-{em}"),
                *em,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.topic_custom_image_icon = None;
                    this.topic_icon_input
                        .update(cx, |i, cx| i.set_value(em_s.clone(), cx));
                }),
            ));
        }
        emoji_row = emoji_row.child(self.secondary_btn(
            "pick-topic-image",
            "上传图片",
            t,
            cx.listener(|this, _, _, cx| {
                this.pick_topic_image_icon(cx);
            }),
        ));
        if self.topic_custom_image_icon.is_some() {
            emoji_row = emoji_row.child(self.secondary_btn(
                "clear-topic-image",
                "改回文字图标",
                t,
                cx.listener(|this, _, _, cx| {
                    this.topic_custom_image_icon = None;
                    cx.notify();
                }),
            ));
        }

        let mut editor = self
            .card(t)
            .gap(px(12.0))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(self.section_heading(
                        t,
                        if self.editing_topic_id.is_some() {
                            "编辑事件"
                        } else {
                            "新建事件"
                        },
                    ))
                    .when(self.editing_topic_id.is_some(), |el| {
                        el.child(self.secondary_btn(
                            "reset-topic-form",
                            "改为新建",
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.start_new_topic_form(cx);
                            }),
                        ))
                    }),
            )
            .child(self.field_label(t, "事件名称"))
            .child(self.topic_name_input.clone())
            .child(self.field_label(t, "图标（可输入表情/短字，或上传本地图片）"))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(10.0))
                    .when_some(self.topic_custom_image_icon.as_deref(), |el, icon| {
                        el.child(self.render_topic_icon(icon, 32.0))
                    })
                    .child(div().flex_1().child(self.topic_icon_input.clone())),
            )
            .child(emoji_row)
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(self.field_label(t, "是否量化程度"))
                    .child(self.pill_btn(
                        "topic-q-yes",
                        "记录程度",
                        self.topic_quantified,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.topic_quantified = true;
                            cx.notify();
                        }),
                    ))
                    .child(self.pill_btn(
                        "topic-q-no",
                        "仅记发生",
                        !self.topic_quantified,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.topic_quantified = false;
                            cx.notify();
                        }),
                    )),
            );

        if self.topic_quantified {
            let mut scale_row = div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(self.field_label(t, "档位数量"));
            for s in 2..=5 {
                scale_row = scale_row.child(self.pill_btn(
                    format!("scale-{s}"),
                    format!("{s} 级"),
                    self.topic_severity_scale == s,
                    t,
                    cx.listener(move |this, _, _, cx| {
                        this.set_topic_scale(s, cx);
                    }),
                ));
            }
            editor = editor.child(scale_row);

            let mut sev_inputs_row = div().flex().flex_row().gap(px(8.0));
            for i in 0..self.topic_severity_scale.clamp(2, 5) as usize {
                sev_inputs_row =
                    sev_inputs_row.child(div().flex_1().child(self.topic_sev_inputs[i].clone()));
            }
            editor = editor
                .child(self.field_label(t, "各档位名称"))
                .child(sev_inputs_row);
        }

        // Quick tags editor
        let mut draft_chips = div().flex().flex_row().flex_wrap().gap(px(6.0));
        for tg in &self.topic_tags_draft {
            let tg_rm = tg.clone();
            draft_chips = draft_chips.child(self.pill_btn(
                format!("rm-tag-{tg}"),
                format!("{tg} ×"),
                false,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.topic_tags_draft.retain(|x| x != &tg_rm);
                    cx.notify();
                }),
            ));
        }

        editor = editor
            .child(self.field_label(t, "快捷标签（点标签可移除）"))
            .child(draft_chips)
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(div().flex_1().child(self.topic_new_tag_input.clone()))
                    .child(self.secondary_btn(
                        "add-tag-btn",
                        "添加标签",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.add_draft_tag(cx);
                        }),
                    )),
            )
            .child(
                div().pt(px(4.0)).child(self.primary_btn(
                    "save-topic-btn",
                    "保存事件",
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.save_topic_form(cx);
                    }),
                )),
            );

        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "事件管理", cx))
            .child(existing_card)
            .child(editor)
            .into_any_element()
    }

    fn render_settings_reminder(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "补记提醒", cx))
            .child(
                self.card(t)
                    .gap(px(12.0))
                    .child(self.section_heading(t, "温和提醒设置"))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(self.field_label(t, "状态"))
                            .child(self.pill_btn(
                                "rem-on",
                                "开启",
                                self.reminder_enabled,
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.reminder_enabled = true;
                                    cx.notify();
                                }),
                            ))
                            .child(self.pill_btn(
                                "rem-off",
                                "关闭",
                                !self.reminder_enabled,
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.reminder_enabled = false;
                                    cx.notify();
                                }),
                            )),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(self.field_label(t, "提醒策略"))
                            .child(self.pill_btn(
                                "rem-next-morning",
                                "次日晨间补记",
                                self.reminder_strategy == ReminderStrategy::NextDayMorning,
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.reminder_strategy = ReminderStrategy::NextDayMorning;
                                    let cur = this.reminder_time_input.read(cx).value().trim().to_string();
                                    if cur.is_empty() || cur == "21:00" {
                                        this.reminder_time_input
                                            .update(cx, |i, cx| i.set_value("09:30", cx));
                                    }
                                    cx.notify();
                                }),
                            ))
                            .child(self.pill_btn(
                                "rem-same-evening",
                                "当日晚间提醒",
                                self.reminder_strategy == ReminderStrategy::SameDayEvening,
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.reminder_strategy = ReminderStrategy::SameDayEvening;
                                    let cur = this.reminder_time_input.read(cx).value().trim().to_string();
                                    if cur.is_empty() || cur == "09:30" {
                                        this.reminder_time_input
                                            .update(cx, |i, cx| i.set_value("21:00", cx));
                                    }
                                    cx.notify();
                                }),
                            )),
                    )
                    .child(self.field_label(t, "提醒时间（HH:mm，同步至移动端）"))
                    .child(div().w(px(180.0)).child(self.reminder_time_input.clone()))
                    .child(
                        div()
                            .text_xs()
                            .text_color(t.text_tertiary)
                            .child("桌面端会在打开时温和提示昨日未记事件，时间配置可通过云同步带到手机端。"),
                    )
                    .child(
                        div()
                            .pt(px(4.0))
                            .flex()
                            .flex_row()
                            .gap(px(8.0))
                            .child(self.primary_btn(
                                "save-reminder-btn",
                                "保存设置",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.save_reminder_settings(cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                "test-reminder-notif-btn",
                                "发送测试通知",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.send_test_notification(cx);
                                }),
                            )),
                    ),
            )
            .into_any_element()
    }

    fn render_settings_location(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let mut source_row = div().flex().flex_row().gap(px(8.0));
        for p in [
            GeocodingProvider::Nominatim,
            GeocodingProvider::OpenMeteo,
            GeocodingProvider::Custom,
        ] {
            source_row = source_row.child(self.pill_btn(
                format!("geo-{}", p.as_str()),
                p.label(),
                self.geocoding_config.provider == p,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.set_geocoding_provider(p, cx);
                }),
            ));
        }

        let mut source_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "当前常用地点"))
            .child(
                div()
                    .text_sm()
                    .text_color(t.accent_text)
                    .child(format!(
                        "📍 {}（{:.2}, {:.2}）",
                        self.default_city.label,
                        self.default_city.latitude,
                        self.default_city.longitude
                    )),
            )
            .child(self.field_label(t, "地点搜索源"))
            .child(source_row);

        if self.geocoding_config.provider == GeocodingProvider::Custom {
            source_card = source_card.child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(div().flex_1().child(self.geocoding_custom_url_input.clone()))
                    .child(self.secondary_btn(
                        "save-custom-geo",
                        "保存",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.save_geocoding_custom_url(cx);
                        }),
                    )),
            );
        }

        // Search card
        let mut search_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "搜索城市或区县"))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(div().flex_1().child(self.city_search_input.clone()))
                    .child(self.primary_btn(
                        "run-city-search",
                        if self.is_city_searching { "搜索中…" } else { "搜索" },
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.search_cities(cx);
                        }),
                    )),
            );

        for (idx, city) in self.city_search_results.iter().enumerate() {
            let c_clone = city.clone();
            search_card = search_card.child(
                div()
                    .id(SharedString::from(format!("city-hit-{idx}")))
                    .px(px(12.0))
                    .py(px(8.0))
                    .rounded(px(8.0))
                    .bg(t.bg_subtle)
                    .cursor_pointer()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .child(div().text_sm().child(city.label.clone()))
                            .when_some(city.region.clone(), |el, reg| {
                                el.child(div().text_xs().text_color(t.text_tertiary).child(reg))
                            }),
                    )
                    .child(div().text_xs().text_color(t.accent_text).child("设为常用"))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select_city(c_clone.clone(), cx);
                    })),
            );
        }

        // 20 preset cities
        let mut preset_grid = div().flex().flex_row().flex_wrap().gap(px(8.0));
        for city in PresetCity::all() {
            let active = city.key == self.default_city.key;
            let c_clone = city.clone();
            preset_grid = preset_grid.child(self.pill_btn(
                format!("preset-city-{}", city.key),
                city.label.clone(),
                active,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.select_city(c_clone.clone(), cx);
                }),
            ));
        }

        let qw_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "和风天气（选填）"))
            .child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("填个人免费 Key 后实时记录优先用国内实测并补充过敏指数，补记自动回退历史气象"),
            )
            .child(self.field_label(t, "接口域名（API Host）"))
            .child(self.qw_host_input.clone())
            .child(self.field_label(t, "API 密钥（留空则默认使用 Open-Meteo）"))
            .child(self.qw_key_input.clone())
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(self.primary_btn(
                        "save-qw-btn",
                        "保存",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.save_qweather_config(cx);
                        }),
                    ))
                    .child(self.secondary_btn(
                        "test-qw-btn",
                        if self.is_qw_testing { "测试中…" } else { "测试连接" },
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.test_qweather_connection(cx);
                        }),
                    )),
            );

        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "常用地点与搜索源", cx))
            .child(source_card)
            .child(qw_card)
            .child(search_card)
            .child(
                self.card(t)
                    .gap(px(10.0))
                    .child(self.section_heading(t, "常见城市快选"))
                    .child(preset_grid),
            )
            .into_any_element()
    }

    fn render_settings_ai(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let mut presets = div().flex().flex_row().flex_wrap().gap(px(8.0));
        for p in AiProviderPreset::all() {
            let url = p.base_url;
            let model = p.model;
            presets = presets.child(self.secondary_btn(
                format!("ai-preset-{}", p.key),
                p.label,
                t,
                cx.listener(move |this, _, _, cx| {
                    this.apply_ai_preset(url, model, cx);
                }),
            ));
        }

        let mut prompt_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "提示词与偏好"))
            .child(self.field_label(t, "分析偏好（选填）"))
            .child(self.ai_pref_input.clone())
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(self.field_label(
                        t,
                        if self.ai_config.system_prompt.trim().is_empty() {
                            "系统提示词（当前使用默认）"
                        } else {
                            "系统提示词（已自定义）"
                        },
                    ))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(8.0))
                            .child(self.secondary_btn(
                                "toggle-prompt-editor",
                                if self.show_full_prompt_editor {
                                    "收起"
                                } else {
                                    "编辑全文"
                                },
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.show_full_prompt_editor = !this.show_full_prompt_editor;
                                    cx.notify();
                                }),
                            ))
                            .child(self.secondary_btn(
                                "reset-prompt-btn",
                                "恢复默认",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.reset_ai_system_prompt(cx);
                                }),
                            )),
                    ),
            );

        if self.show_full_prompt_editor {
            prompt_card = prompt_card.child(self.ai_prompt_input.clone()).child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("支持直接修改或粘贴整段提示词，回车换行；留空或点「恢复默认」即还原。"),
            );
        }

        let mut api_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "模型接口"))
            .child(presets)
            .child(self.field_label(t, "接口地址"))
            .child(self.ai_base_url_input.clone())
            .child(self.field_label(t, "模型名称"))
            .child(self.ai_model_input.clone())
            .child(self.field_label(t, "API 密钥（本机/局域网模型可留空）"))
            .child(self.ai_key_input.clone())
            .child(self.field_label(t, "请求超时时长（10–600 秒）"))
            .child(self.ai_timeout_input.clone())
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .pt(px(4.0))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(2.0))
                            .child(div().text_sm().text_color(t.text_primary).child("流式输出"))
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(t.text_tertiary)
                                    .child("开启后实时显示生成内容，关闭则等待完整返回"),
                            ),
                    )
                    .child(self.pill_btn(
                        "toggle-ai-stream-btn",
                        if self.ai_stream_enabled { "已开启" } else { "已关闭" },
                        self.ai_stream_enabled,
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.toggle_ai_stream_enabled(cx);
                        }),
                    )),
            )
            .child(
                div()
                    .pt(px(4.0))
                    .flex()
                    .flex_row()
                    .gap(px(10.0))
                    .child(self.secondary_btn(
                        "test-ai-btn",
                        if self.is_ai_testing {
                            "测试中…"
                        } else {
                            "测试连接"
                        },
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.test_ai_connection(cx);
                        }),
                    ))
                    .child(self.primary_btn(
                        "save-ai-btn",
                        "保存配置",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.save_ai_config(cx);
                        }),
                    )),
            );

        if let Some((ok, ref msg)) = self.ai_test_feedback {
            api_card = api_card.child(
                div()
                    .text_xs()
                    .text_color(if ok { t.accent_text } else { t.danger })
                    .child(format!("{} {}", if ok { "✓" } else { "✕" }, msg)),
            );
        }

        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "AI 分析", cx))
            .child(api_card)
            .child(prompt_card.child(
                div().pt(px(4.0)).child(self.primary_btn(
                    "save-ai-prompt-btn",
                    "保存提示词与配置",
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.save_ai_config(cx);
                    }),
                )),
            ))
            .into_any_element()
    }

    fn render_settings_sync(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let mut peer_card = self
            .card(t)
            .gap(px(10.0))
            .child(self.section_heading(t, "局域网点对点同步（互为服务端与客户端）"))
            .child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("同一局域网（或内网）下任意两台设备直连，一次请求双向无损合并。"),
            );

        if let Some(ref srv) = self.peer_server {
            let srv_info = div()
                .flex()
                .flex_col()
                .gap(px(6.0))
                .child(
                    div()
                        .text_xs()
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.accent_text)
                        .child("本机服务运行中（手机端扫码或手填即可一键同步）"),
                )
                .child(
                    div()
                        .text_sm()
                        .text_color(t.text_primary)
                        .child(format!("连接地址：{}", srv.lan_url)),
                )
                .child(
                    div()
                        .text_sm()
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child(format!("配对码：{}", srv.pair_code)),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .pt(px(4.0))
                        .child(self.secondary_btn(
                            "peer-refresh-code",
                            "刷新配对码",
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.refresh_peer_server_code(cx);
                            }),
                        ))
                        .child(self.secondary_btn(
                            "peer-stop-server",
                            "停止服务",
                            t,
                            cx.listener(|this, _, _, cx| {
                                this.toggle_peer_server(cx);
                            }),
                        )),
                );
            let mut srv_row = div()
                .p(px(12.0))
                .rounded(px(10.0))
                .bg(t.accent_soft)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(14.0))
                .child(div().flex_1().child(srv_info));
            if let Some(ref qr_img) = self.peer_server_qr_image {
                srv_row = srv_row.child(
                    div()
                        .p(px(6.0))
                        .rounded(px(10.0))
                        .bg(rgb(0xFFFFFF))
                        .child(img(qr_img.clone()).w(px(128.0)).h(px(128.0))),
                );
            }
            peer_card = peer_card.child(srv_row);
        } else {
            peer_card = peer_card.child(
                div().child(self.secondary_btn(
                    "peer-start-server",
                    "开启本机服务（生成同步二维码）",
                    t,
                    cx.listener(|this, _, _, cx| {
                        this.toggle_peer_server(cx);
                    }),
                )),
            );
        }

        if !self.discovered_peers.is_empty() {
            let mut found_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
            for (idx, p) in self.discovered_peers.iter().enumerate() {
                let u = p.url.clone();
                let label = format!(
                    "📡 {} · {}{}",
                    p.name,
                    p.url.trim_start_matches("http://"),
                    if p.encrypted { " 🔒" } else { "" }
                );
                found_row = found_row.child(self.pill_btn(
                    format!("disc-peer-{idx}"),
                    label,
                    false,
                    t,
                    cx.listener(move |this, _, _, cx| {
                        this.select_discovered_peer(u.clone(), cx);
                    }),
                ));
            }
            peer_card = peer_card
                .child(self.field_label(t, "局域网自动发现的附近设备（点击自动填入地址）"))
                .child(found_row);
        } else {
            peer_card = peer_card.child(
                div()
                    .text_xs()
                    .text_color(t.text_tertiary)
                    .child("正在自动发现局域网内已开启服务的其他设备…"),
            );
        }

        peer_card = peer_card
            .child(self.field_label(t, "连接对方设备地址"))
            .child(self.peer_url_input.clone())
            .child(self.field_label(t, "对方 6 位配对码"))
            .child(self.peer_code_input.clone())
            .child(self.field_label(t, "加密口令（选填，两端开启服务与连接时保持一致）"))
            .child(self.peer_passphrase_input.clone())
            .child(
                div()
                    .pt(px(4.0))
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(self.primary_btn(
                        "peer-sync-now",
                        if self.is_peer_syncing {
                            "同步中…"
                        } else {
                            "立即双向同步"
                        },
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.run_peer_sync(cx);
                        }),
                    ))
                    .child(self.secondary_btn(
                        "peer-test-conn",
                        "测试连接",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.test_peer_connection(cx);
                        }),
                    )),
            );

        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "多端同步", cx))
            .child(peer_card)
            .child(
                self.card(t)
                    .gap(px(10.0))
                    .child(self.section_heading(t, "WebDAV 云同步"))
                    .child(self.field_label(t, "同步文件地址"))
                    .child(self.webdav_url_input.clone())
                    .child(self.field_label(t, "账号"))
                    .child(self.webdav_user_input.clone())
                    .child(self.field_label(t, "应用密码"))
                    .child(self.webdav_pass_input.clone())
                    .child(self.field_label(t, "加密口令（选填，多端须一致）"))
                    .child(self.webdav_e2ee_input.clone())
                    .child(
                        div()
                            .pt(px(6.0))
                            .flex()
                            .flex_row()
                            .gap(px(10.0))
                            .child(self.primary_btn(
                                "sync-now-btn",
                                if self.is_syncing { "同步中…" } else { "立即同步" },
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.run_webdav_sync(cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                "save-sync-btn",
                                "保存",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.save_webdav_config(cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                "test-sync-btn",
                                "测试连接",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.test_webdav(cx);
                                }),
                            )),
                    ),
            )
            .into_any_element()
    }

    fn render_settings_data(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "数据导入与导出", cx))
            .child(
                self.card(t)
                    .gap(px(12.0))
                    .child(self.section_heading(t, "导出到本地下载目录"))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap(px(10.0))
                            .child(self.primary_btn(
                                "export-json-btn",
                                "导出完整备份",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.export_json_backup(cx);
                                }),
                            ))
                            .child(self.secondary_btn(
                                "export-csv-btn",
                                "导出表格文件",
                                t,
                                cx.listener(|this, _, _, cx| {
                                    this.export_csv_table(cx);
                                }),
                            )),
                    ),
            )
            .child(
                self.card(t)
                    .gap(px(10.0))
                    .child(self.section_heading(t, "合并导入备份"))
                    .child(self.import_path_input.clone())
                    .child(self.secondary_btn(
                        "import-json-btn",
                        "从路径合并导入",
                        t,
                        cx.listener(|this, _, _, cx| {
                            this.import_json_backup(cx);
                        }),
                    )),
            )
            .into_any_element()
    }

    fn render_settings_appearance(&self, t: JiTheme, cx: &mut Context<Self>) -> AnyElement {
        let mut choices = div().flex().flex_wrap().gap(px(10.0));
        for preview in JiTheme::presets(t.is_dark) {
            let id = preview.style_id;
            let selected = t.style_id == id;
            choices = choices.child(
                div()
                    .id(SharedString::from(format!("style-{id}")))
                    .w(px(152.0))
                    .p(px(16.0))
                    .rounded(px(preview.card_radius))
                    .cursor_pointer()
                    .bg(preview.bg_surface)
                    .border_2()
                    .border_color(if selected { t.accent } else { preview.border_subtle })
                    .text_color(preview.accent_text)
                    .child(format!("{}{}", preview.style_label, if selected { " ✓" } else { "" }))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.set_interface_style(id, cx);
                        window.set_background_appearance(this.theme.window_appearance());
                    })),
            );
        }

        div()
            .flex()
            .flex_col()
            .gap(px(16.0))
            .child(self.settings_sub_header(t, "外观", cx))
            .child(
                div()
                    .flex()
                    .gap(px(8.0))
                    .child(self.pill_btn(
                        "theme-light-card",
                        "浅色",
                        !t.is_dark,
                        t,
                        cx.listener(|this, _, _, cx| this.set_theme_dark(false, cx)),
                    ))
                    .child(self.pill_btn(
                        "theme-dark-card",
                        "深色",
                        t.is_dark,
                        t,
                        cx.listener(|this, _, _, cx| this.set_theme_dark(true, cx)),
                    )),
            )
            .child(self.section_heading(t, "界面风格"))
            .child(choices)
            .into_any_element()
    }

    // ==================== SMALL UI HELPERS ====================

    fn page_title(&self, t: JiTheme, title: &'static str) -> Div {
        div()
            .text_2xl()
            .font_weight(FontWeight::BOLD)
            .when(t.style_id == "metro", |el| el.text_3xl().font_weight(FontWeight::LIGHT))
            .when(t.style_id == "material1", |el| {
                el.px(px(18.0))
                    .py(px(14.0))
                    .rounded(px(2.0))
                    .bg(t.accent)
                    .text_color(t.on_accent)
                    .text_xl()
                    .font_weight(FontWeight::MEDIUM)
                    .shadow_md()
            })
            .when(t.style_id == "material3", |el| el.text_3xl().font_weight(FontWeight::MEDIUM))
            .child(title)
    }

    fn section_heading(&self, t: JiTheme, text: impl Into<SharedString>) -> Div {
        div()
            .text_sm()
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(t.text_primary)
            .child(text.into())
    }

    fn field_label(&self, t: JiTheme, text: &'static str) -> Div {
        div()
            .text_xs()
            .text_color(t.text_secondary)
            .child(text)
    }

    fn card(&self, t: JiTheme) -> Div {
        div()
            .w_full()
            .px(px(20.0))
            .py(px(18.0))
            .rounded(px(t.card_radius))
            .bg(t.bg_surface)
            .border_1()
            .border_color(t.border_subtle)
            .when(t.style_id == "material1", |el| el.border_0().shadow_md())
            .when(t.style_id == "material3", |el| el.border_0())
            .when_some(t.glass_card_bg, |el, bg| {
                el.bg(bg).border_color(t.glass_rim).shadow_md()
            })
            .flex()
            .flex_col()
    }

    fn kpi_card(
        &self,
        t: JiTheme,
        label: &'static str,
        value: impl Into<SharedString>,
        sub: impl Into<SharedString>,
    ) -> Div {
        div()
            .flex_1()
            .p(px(16.0))
            .rounded(px(t.card_radius))
            .bg(t.bg_surface)
            .border_1()
            .border_color(t.border_subtle)
            .when(t.style_id == "material1", |el| el.border_0().shadow_md())
            .when(t.style_id == "material3", |el| el.border_0())
            .when_some(t.glass_card_bg, |el, bg| {
                el.bg(bg).border_color(t.glass_rim).shadow_md()
            })
            .flex()
            .flex_col()
            .gap(px(4.0))
            .child(div().text_xs().text_color(t.text_tertiary).child(label))
            .child(
                div()
                    .text_2xl()
                    .font_weight(FontWeight::BOLD)
                    .text_color(t.text_primary)
                    .child(value.into()),
            )
            .child(
                div()
                    .text_xs()
                    .text_color(t.accent_text)
                    .child(sub.into()),
            )
    }

    fn pill_btn(
        &self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        active: bool,
        t: JiTheme,
        on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut gpui::App) + 'static,
    ) -> impl IntoElement {
        let is_glass = t.style_id == "glass";
        let is_md1 = t.style_id == "material1";
        let is_md2 = t.style_id == "material2";
        let is_md3 = t.style_id == "material3";
        div()
            .id(ElementId::Name(id.into()))
            .px(px(13.0))
            .py(px(6.0))
            .rounded(px(if is_md3 { 8.0 } else { t.control_radius }))
            .cursor_pointer()
            .bg(if active {
                if is_glass {
                    t.accent_soft.opacity(0.80)
                } else if is_md1 {
                    t.accent
                } else {
                    t.accent_soft
                }
            } else if is_md3 {
                rgba(0)
            } else {
                t.bg_surface
            })
            .border_1()
            .border_color(if active {
                if is_md1 || is_md2 || is_md3 {
                    rgba(0)
                } else {
                    t.accent
                }
            } else if is_glass {
                t.glass_rim
            } else if is_md1 {
                rgba(0)
            } else {
                t.border_subtle
            })
            .when(is_md1 || (is_glass && active), |el| el.shadow_sm())
            .hover(move |s| {
                if active {
                    s.bg(if is_md1 { t.accent } else { t.accent_soft })
                } else {
                    s.bg(t.bg_subtle)
                        .border_color(if is_glass {
                            t.glass_rim
                        } else if is_md1 {
                            rgba(0)
                        } else {
                            t.border_strong
                        })
                }
            })
            .text_xs()
            .font_weight(if active {
                FontWeight::SEMIBOLD
            } else {
                FontWeight::NORMAL
            })
            .text_color(if active {
                if is_md1 {
                    t.on_accent
                } else {
                    t.accent_text
                }
            } else {
                t.text_secondary
            })
            .child(label.into())
            .on_click(on_click)
    }

    fn primary_btn(
        &self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        t: JiTheme,
        on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut gpui::App) + 'static,
    ) -> impl IntoElement {
        let is_md1 = t.style_id == "material1";
        let is_md2 = t.style_id == "material2";
        let is_md3 = t.style_id == "material3";
        div()
            .id(ElementId::Name(id.into()))
            .px(px(18.0))
            .py(px(9.0))
            .rounded(px(if is_md3 { 16.0 } else { t.control_radius }))
            .cursor_pointer()
            .bg(if is_md3 { t.fab } else { t.accent })
            .when(is_md1 || is_md2 || is_md3, |el| el.shadow_sm())
            .hover(|s| s.opacity(0.92))
            .text_sm()
            .font_weight(FontWeight::MEDIUM)
            .text_color(if is_md3 { t.on_fab } else { t.on_accent })
            .child(label.into())
            .on_click(on_click)
    }

    fn secondary_btn(
        &self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        t: JiTheme,
        on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut gpui::App) + 'static,
    ) -> impl IntoElement {
        let is_glass = t.style_id == "glass";
        div()
            .id(ElementId::Name(id.into()))
            .px(px(13.0))
            .py(px(7.0))
            .rounded(px(t.control_radius))
            .cursor_pointer()
            .bg(t.bg_surface)
            .border_1()
            .border_color(if is_glass { t.glass_rim } else { t.border_subtle })
            .hover(move |s| {
                s.bg(t.bg_subtle)
                    .border_color(if is_glass { t.glass_rim } else { t.border_strong })
            })
            .text_xs()
            .text_color(t.text_primary)
            .child(label.into())
            .on_click(on_click)
    }

    fn danger_btn(
        &self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        t: JiTheme,
        on_click: impl Fn(&gpui::ClickEvent, &mut Window, &mut gpui::App) + 'static,
    ) -> impl IntoElement {
        div()
            .id(ElementId::Name(id.into()))
            .px(px(13.0))
            .py(px(7.0))
            .rounded(px(t.control_radius))
            .cursor_pointer()
            .bg(t.warm_bg)
            .border_1()
            .border_color(t.danger)
            .hover(|s| s.opacity(0.88))
            .text_xs()
            .text_color(t.danger)
            .child(label.into())
            .on_click(on_click)
    }
}
