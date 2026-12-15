// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {_} from './i18n.js';
import {DEFAULT_PRESET, PRESETS, SEPARATORS, getSeparator} from './presets.js';

const CLICKS = [['raise', 'Open media player'], ['playpause', 'Play / pause'],
    ['next', 'Next track'], ['previous', 'Previous track'],
    ['prefs', 'Open settings'], ['copy', 'Copy song name'], ['none', 'Do nothing']];

const CARD_CSS = `
flowboxchild.trackline-preset { padding: 6px; border-radius: 16px; }
flowboxchild.trackline-preset:selected {
    background-color: alpha(@accent_bg_color, 0.16);
    outline: 2px solid @accent_bg_color;
    outline-offset: -2px;
}
/* o painel do GNOME é escuro: a prévia simula isso, senão visuais claros somem */
.trackline-preset-panel { background-color: #0d0d0d; border-radius: 12px; padding: 8px 10px; }
.trackline-preset-pill { padding: 6px 16px; border-radius: 999px; }
.trackline-preset-name { font-size: 0.85em; opacity: 0.8; }
`;

// Pango não entende rgba(): converte para foreground (#rrggbb) + alpha.
function span(color, text) {
    const hex = /^#([\da-f]{6})$/i.exec(color);
    const [r, g, b, a] = hex
        ? [...hex[1].match(/../g).map(v => parseInt(v, 16)), 1]
        : (color.match(/[\d.]+/g) ?? []).map(Number);
    const h = v => Math.round(v).toString(16).padStart(2, '0');
    const alpha = Math.max(1, Math.round((a ?? 1) * 65535));
    return `<span foreground="#${h(r)}${h(g)}${h(b)}" alpha="${alpha}">${text}</span>`;
}

const escape = text => text.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]);

export default class TracklinePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const handlers = [];
        window.connect('close-request', () => {
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });
        const watch = (key, update) => {
            handlers.push(settings.connect(`changed::${key}`, update));
            update();
        };
        const page = (title, icon) => {
            const result = new Adw.PreferencesPage({title: _(title), icon_name: icon});
            window.add(result);
            return result;
        };
        const group = (parent, title, description = '') => {
            const result = new Adw.PreferencesGroup({title: title ? _(title) : '',
                description: description ? _(description) : ''});
            parent.add(result);
            return result;
        };
        // options: [valor, texto em inglês] ou [valor, texto já pronto, false]
        const combo = (parent, key, title, options) => {
            const row = new Adw.ComboRow({title: _(title),
                model: Gtk.StringList.new(options.map(([, label, translate = true]) =>
                    translate ? _(label) : label))});
            parent.add(row);
            watch(key, () => {
                const index = options.findIndex(([value]) => value === settings.get_string(key));
                row.selected = Math.max(index, 0);
            });
            row.connect('notify::selected', () =>
                settings.set_string(key, options[row.selected][0]));
            return row;
        };
        const toggle = (parent, key, title, subtitle = '') => {
            const row = new Adw.SwitchRow({title: _(title), subtitle: subtitle ? _(subtitle) : ''});
            parent.add(row);
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            return row;
        };
        const spin = (parent, key, title, lower, upper, step, subtitle = '') => {
            const row = new Adw.SpinRow({title: _(title), subtitle: subtitle ? _(subtitle) : '',
                adjustment: new Gtk.Adjustment({lower, upper, step_increment: step})});
            parent.add(row);
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            return row;
        };
        // Mostra a linha apenas enquanto a condição sobre a chave for verdadeira.
        const showWhen = (row, key, test) =>
            watch(key, () => (row.visible = test(settings.get_string(key))));

        // ---- Geral ----
        const general = page('General', 'preferences-system-symbolic');
        const position = group(general, 'Panel position');
        combo(position, 'panel-box', 'Region',
            [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]);
        spin(position, 'panel-order', 'Order', 1, 30, 1,
            '1 is the first in the region; 2 comes right after it');

        const paused = group(general, 'When paused');
        combo(paused, 'when-paused', 'Behavior', [['dim', 'Fade'],
            ['dim-strong', 'Fade strongly'], ['gray', 'Grayscale'], ['keep', 'Keep as is'],
            ['pause-icon', 'Pause icon'], ['icon', 'Icon only'],
            ['hide-delay', 'Hide after a delay'], ['hide', 'Hide']]);
        const delay = spin(paused, 'pause-hide-delay', 'Hide after', 5, 3600, 5,
            'Seconds paused before it disappears');
        showWhen(delay, 'when-paused', mode => mode === 'hide-delay');
        const freeze = toggle(paused, 'pause-stop-scroll', 'Freeze scrolling',
            'Stop the text from scrolling while paused');
        showWhen(freeze, 'when-paused', mode => mode !== 'hide');

        const mouse = group(general, 'Mouse');
        combo(mouse, 'left-click', 'Left click', CLICKS);
        combo(mouse, 'double-click', 'Double click', CLICKS);
        combo(mouse, 'middle-click', 'Middle click', CLICKS);
        combo(mouse, 'right-click', 'Right click', CLICKS);
        combo(mouse, 'scroll-action', 'Scroll wheel', [['track', 'Change track'],
            ['volume', 'Change volume'], ['seek', 'Seek in the song'], ['none', 'Do nothing']]);
        const invert = toggle(mouse, 'scroll-invert', 'Invert scroll direction');
        showWhen(invert, 'scroll-action', action => action !== 'none');

        // ---- Texto ----
        const text = page('Text', 'format-text-bold-symbolic');
        const content = group(text, 'Content');
        combo(content, 'text-format', 'Show', [['title-artist', 'Song and artist'],
            ['artist-title', 'Artist and song'], ['title', 'Song only'],
            ['artist', 'Artist only'], ['icon', 'Icon only']]);
        // Cada opção já mostra como o texto fica: "Música ✦ Artista".
        combo(content, 'separator', 'Separator', SEPARATORS.map(({id, name}) =>
            [id, id === 'none' ? `${_('Song')}  ${_('Artist')}  (${_(name)})`
                : `${_('Song')}  ${id}  ${_('Artist')}  (${_(name)})`, false]));
        toggle(content, 'show-icon', 'Show the icon');
        const long = group(text, 'Long texts');
        combo(long, 'long-text', 'When it does not fit',
            [['scroll', 'Scroll'], ['ellipsize', 'Cut with ellipsis']]);
        spin(long, 'max-width', 'Maximum text width', 0, 1200, 20, '0 uses all the free space');
        spin(long, 'scroll-speed', 'Scroll speed', 10, 120, 5, 'Pixels per second');
        spin(long, 'scroll-pause', 'Pause before scrolling', 0, 10, 1, 'Seconds');

        // ---- Aparência ----
        const look = page('Appearance', 'applications-graphics-symbolic');
        const styleGroup = group(look, 'Style', 'Pick a ready-made look');
        this._buildPresets(styleGroup, settings, watch);

        const progress = group(look, 'Progress line');
        toggle(progress, 'show-progress', 'Show progress');
        spin(progress, 'line-width', 'Line thickness', 1, 4, 1);

        const advanced = group(look, 'Advanced');
        spin(advanced, 'end-lead', 'Close the outline early', 0, 120, 5,
            'In tenths of a second; increase if you use crossfade');

        this._buildAbout(window);

        const reset = new Gtk.Button({label: _('Restore defaults'), halign: Gtk.Align.CENTER});
        reset.connect('clicked', () => settings.list_keys()
            .forEach(key => settings.reset(key)));
        group(look, '').add(reset);
    }

    /** Aba "Sobre": nome, descrição, versão, licença e link. */
    _buildAbout(window) {
        const about = new Adw.PreferencesPage({title: _('About'), icon_name: 'help-about-symbolic'});
        window.add(about);

        const header = new Adw.PreferencesGroup();
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8,
            halign: Gtk.Align.CENTER, margin_top: 12, margin_bottom: 12});
        box.append(new Gtk.Image({icon_name: 'audio-x-generic-symbolic', pixel_size: 64}));
        const name = new Gtk.Label({label: this.metadata.name});
        name.add_css_class('title-1');
        box.append(name);
        const description = new Gtk.Label({label: _(this.metadata.description), wrap: true,
            justify: Gtk.Justification.CENTER});
        description.add_css_class('dim-label');
        box.append(description);
        header.add(box);
        about.add(header);

        const info = new Adw.PreferencesGroup({title: _('Information')});
        about.add(info);
        const row = (title, subtitle) => {
            const result = new Adw.ActionRow({title: _(title), subtitle, subtitle_selectable: true});
            info.add(result);
            return result;
        };
        row('License', 'GPL-2.0-or-later');
        if (this.metadata.url) {
            const link = row('Source code', this.metadata.url);
            link.add_suffix(new Gtk.LinkButton({uri: this.metadata.url, valign: Gtk.Align.CENTER,
                label: '', icon_name: 'adw-external-link-symbolic'}));
        }
    }

    /** Grade de cartões: cada um é uma prévia do visual pronto. */
    _buildPresets(parent, settings, watch) {
        const provider = new Gtk.CssProvider();
        let css = CARD_CSS;
        for (const [id, preset] of Object.entries(PRESETS)) {
            css += `.trackline-preset-pill.p-${id} { background-color: ${preset.background};
                border: 2px solid ${preset.progress}; }\n`;
        }
        provider.load_from_string(css);
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

        const flow = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.SINGLE,
            homogeneous: true,
            min_children_per_line: 2,
            max_children_per_line: 3,
            column_spacing: 6,
            row_spacing: 6,
            activate_on_single_click: true,
        });
        const children = new Map();
        const pills = [];
        for (const [id, preset] of Object.entries(PRESETS)) {
            const pill = new Gtk.Label({
                use_markup: true,
                ellipsize: Pango.EllipsizeMode.END,
                halign: Gtk.Align.CENTER,
            });
            pills.push([pill, preset]);
            pill.add_css_class('trackline-preset-pill');
            pill.add_css_class(`p-${id}`);
            const name = new Gtk.Label({label: _(preset.name)});
            name.add_css_class('trackline-preset-name');
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6,
                margin_top: 4, margin_bottom: 4, margin_start: 4, margin_end: 4});
            const panel = new Gtk.Box({halign: Gtk.Align.FILL});
            panel.add_css_class('trackline-preset-panel');
            panel.append(pill);
            pill.hexpand = true;
            box.append(panel);
            box.append(name);
            const child = new Gtk.FlowBoxChild({child: box});
            child.add_css_class('trackline-preset');
            flow.append(child);
            children.set(child, id);
        }
        // A prévia mostra o separador que o usuário escolheu.
        watch('separator', () => {
            const id = getSeparator(settings.get_string('separator')).id;
            const glyph = id === 'none' ? '' : id;
            for (const [pill, preset] of pills) {
                pill.label = `<b>${span(preset.title, escape(_('Song')))}</b>`
                    + span(preset.artist, `  ${escape(glyph)}  ${escape(_('Artist'))}`);
            }
        });
        let syncing = false;
        flow.connect('child-activated', (_flow, child) => {
            if (!syncing)
                settings.set_string('preset', children.get(child));
        });
        watch('preset', () => {
            const current = settings.get_string('preset');
            const target = [...children].find(([, id]) => id === current) ??
                [...children].find(([, id]) => id === DEFAULT_PRESET);
            syncing = true;
            flow.select_child(target[0]);
            syncing = false;
        });
        parent.add(flow);
    }
}
