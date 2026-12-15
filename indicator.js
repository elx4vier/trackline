// SPDX-License-Identifier: GPL-2.0-or-later

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gvc from 'gi://Gvc';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {getPreset, getSeparator} from './presets.js';

const BUS_NAME = 'org.mpris.MediaPlayer2.spotify';
const OBJECT_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const VOLUME_STEP = 0.05;
const SEEK_STEP = 5 * 1000000; // µs
const APP_IDS = ['spotify.desktop', 'com.spotify.Client.desktop',
    'spotify_spotify.desktop', 'spotify-launcher.desktop'];
const MIN_TEXT_WIDTH = 120;
const SAFETY_MARGIN = 16;
const BOX_GAP = 8;
const LOOP_GAP = 48;
const METADATA_SETTLE = 200; // ms sem mudanças antes de exibir a nova faixa
const TICK = 200; // ms entre atualizações do contorno
const POLL_EVERY = 5; // consulta a posição real a cada N ticks
// Aceita "rgb(r,g,b)", "rgba(r,g,b,a)" e "#rrggbb" (formatos das preferências).
function parseColor(text) {
    const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(text);
    if (hex)
        return [...hex.slice(1).map(v => parseInt(v, 16) / 255), 1];
    const [r = 255, g = 255, b = 255, a = 1] = (text.match(/[\d.]+/g) ?? []).map(Number);
    return [r / 255, g / 255, b / 255, a];
}

// Mesma cor com a opacidade multiplicada por `factor`, em sintaxe CSS.
function withAlpha(text, factor) {
    const [r, g, b, a] = parseColor(text);
    return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${(a * factor).toFixed(2)})`;
}

// Remove controles, caracteres inválidos/sem glifo; preserva o ZWJ dos emojis.
const cleanText = text => String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/(?![\u200C\u200D])[\p{C}\uFFFC\uFFFD]/gu, '')
    .trim();

function roundedPath(cr, x, y, w, h) {
    const r = Math.min(w, h) / 2;
    const quarter = Math.PI / 2;
    cr.newSubPath();
    cr.moveTo(x + w / 2, y);
    cr.lineTo(x + w - r, y);
    cr.arc(x + w - r, y + r, r, -quarter, 0);
    cr.lineTo(x + w, y + h - r);
    cr.arc(x + w - r, y + h - r, r, 0, quarter);
    cr.lineTo(x + r, y + h);
    cr.arc(x + r, y + h - r, r, quarter, 2 * quarter);
    cr.lineTo(x, y + r);
    cr.arc(x + r, y + r, r, 2 * quarter, 3 * quarter);
    cr.closePath();
    return 2 * (w - 2 * r) + 2 * (h - 2 * r) + 2 * Math.PI * r;
}

export class TracklineController {
    constructor(settings, openPreferences) {
        this._settings = settings;
        this._openPreferences = openPreferences;
        this._proxy = null;
        this._onChanged = null;
        this._timeoutId = 0;
        this._textWidth = 0;
        this._width = 0;
        this._scrolling = false;

        this._icon = new St.Icon({
            style_class: 'trackline-icon',
            fallback_icon_name: 'audio-x-generic-symbolic',
        });
        this._copies = [this._createCopy(), this._createCopy()];
        this._track = new St.BoxLayout({style: `spacing: ${LOOP_GAP}px;`});
        for (const copy of this._copies)
            this._track.add_child(copy.box);
        this._viewport = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._viewport.add_child(this._track);

        this._content = new St.BoxLayout({
            style_class: 'trackline-pill',
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._content.add_child(this._icon);
        this._content.add_child(this._viewport);

        this._outline = new St.DrawingArea({x_expand: true, y_expand: true});
        this._outline.connect('repaint', area => this._drawOutline(area));

        this._pill = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._pill.add_child(this._outline);
        this._pill.add_child(this._content);

        this._progress = 0;
        this._trackKey = null;
        this._length = 0;
        this._position = 0;
        this._positionAt = GLib.get_monotonic_time();
        this._playing = false;
        this._hasPosition = false;
        this._tickId = 0;
        this._settleId = 0;
        this._ticks = 0;
        this._label = '';
        this._collapsed = false; // pausado no modo "só o ícone"
        this._pauseIcon = false; // pausado no modo "ícone de pausa"
        this._hold = false; // rolagem congelada durante a pausa
        this._pauseExpired = false;
        this._pauseTimerId = 0;
        this._clickTimerId = 0;
        this._scrollAccum = 0;
        this._lastSmoothScroll = 0;
        this._pauseGicon = new Gio.ThemedIcon({name: 'media-playback-pause-symbolic'});

        this._button = new St.Button({
            style_class: 'panel-button trackline',
            child: this._pill,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE,
            y_expand: true,
        });
        this._button.connect('clicked', (_button, number) => {
            try {
                if (number === 1 && this._settings.get_string('double-click') !== 'none') {
                    this._leftClick();
                    return;
                }
                const key = ['left-click', 'middle-click', 'right-click'][number - 1] ?? 'left-click';
                this._run(this._settings.get_string(key));
            } catch (error) {
                logError(error, 'Trackline: click');
            }
        });
        this._button.connect('scroll-event', (_button, event) => {
            try {
                return this._onScroll(event);
            } catch (error) {
                logError(error, 'Trackline: scroll');
                return Clutter.EVENT_STOP;
            }
        });
        for (const property of ['hover', 'pressed'])
            this._button.connect(`notify::${property}`, () => this._outline.queue_repaint());
        this.actor = new St.Bin({child: this._button, y_expand: true, visible: false});
    }

    /** Converte a antiga chave "scroll-changes-track" (removida das preferências). */
    _migrateSettings() {
        // Com um schema compilado antigo a chave pode não existir.
        if (!this._settings.settings_schema.has_key('scroll-changes-track'))
            return;
        const old = this._settings.get_user_value('scroll-changes-track');
        if (!old)
            return;
        if (!old.unpack() && !this._settings.get_user_value('scroll-action'))
            this._settings.set_string('scroll-action', 'none');
        this._settings.reset('scroll-changes-track');
    }

    enable(onChanged) {
        this._onChanged = onChanged;
        this._migrateSettings();
        this._viewport.connectObject('notify::mapped', () => this._restartScroll(), this);
        this._settings.connectObject('changed', (_settings, key) => {
            // Reavalia o "esconder após um tempo" só se a pausa foi reconfigurada.
            if (key === 'when-paused' || key === 'pause-hide-delay') {
                this._clearPauseTimer();
                this._pauseExpired = false;
            }
            this._text = null;
            this._width = 0;
            this._sync();
            this._restartScroll();
            this._outline.queue_repaint();
        }, this);
        Shell.AppSystem.get_default().connectObject(
            'installed-changed', () => this._sync(), this);

        this._proxy = new Gio.DBusProxy({
            g_connection: Gio.DBus.session,
            g_name: BUS_NAME,
            g_object_path: OBJECT_PATH,
            g_interface_name: 'org.mpris.MediaPlayer2.Player',
            g_flags: Gio.DBusProxyFlags.DO_NOT_AUTO_START,
        });
        this._proxy.connectObject(
            'g-properties-changed', () => this._queueSync(),
            'notify::g-name-owner', () => this._queueSync(),
            'g-signal', (_proxy, _sender, signal, parameters) => {
                if (signal === 'Seeked')
                    this._setPosition(parameters.recursiveUnpack()[0]);
            },
            this);
        this._cancellable = new Gio.Cancellable();
        this._proxy.init_async(GLib.PRIORITY_DEFAULT, this._cancellable, (proxy, result) => {
            try {
                proxy.init_finish(result);
            } catch (error) {
                if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    logError(error, 'Trackline');
                return;
            }
            this._sync();
        });
    }

    destroy() {
        this._cancellable?.cancel();
        this._stopScroll();
        this._stopTick();
        this._clearPauseTimer();
        this._mixer?.close();
        this._mixer = null;
        if (this._clickTimerId) {
            GLib.source_remove(this._clickTimerId);
            this._clickTimerId = 0;
        }
        if (this._settleId) {
            GLib.source_remove(this._settleId);
            this._settleId = 0;
        }
        this._viewport.disconnectObject(this);
        this._settings.disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        this._proxy?.disconnectObject(this);
        this._proxy = null;
        this._onChanged = null;
        this.actor.destroy();
        this.actor = null;
    }

    /** Posiciona pela região e pela ordem (1 = primeiro item visível). */
    place() {
        const boxes = {left: Main.panel._leftBox, center: Main.panel._centerBox,
            right: Main.panel._rightBox};
        const box = boxes[this._settings.get_string('panel-box')] ?? Main.panel._leftBox;
        const parent = this.actor.get_parent();
        if (parent !== box) {
            parent?.remove_child(this.actor);
            box.add_child(this.actor);
        }

        const others = box.get_children().filter(child => child !== this.actor);
        const next = others.filter(child => child.visible)[
            this._settings.get_int('panel-order') - 1];
        const index = next ? others.indexOf(next) : others.length;
        // set_child_at_index não emite child-added, então outras extensões
        // não reordenam o painel em resposta (evita disputa sem fim).
        if (box.get_children().indexOf(this.actor) !== index)
            box.set_child_at_index(this.actor, index);
    }

    /** Ocupa todo o espaço livre do painel, sem apertar os demais itens. */
    fit() {
        const boxes = [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox];
        const vertical = Main.panel.height > Main.panel.width;
        const panelLength = vertical ? Main.panel.height : Main.panel.width;
        const thickness = vertical ? Main.panel.width : Main.panel.height;
        const box = this.actor.get_parent();
        if (!box || !this.actor.visible)
            return;

        const iconOnly = this._settings.get_string('text-format') === 'icon' || this._collapsed;
        this._viewport.visible = !vertical && !iconOnly;
        this._icon.visible = vertical || iconOnly || this._pauseIcon ||
            this._settings.get_boolean('show-icon');
        if (iconOnly)
            this._content.add_style_class_name('icon-only');
        else
            this._content.remove_style_class_name('icon-only');
        if (vertical)
            this._content.add_style_class_name('vertical');
        else
            this._content.remove_style_class_name('vertical');
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        // Altura explícita: o contorno fica afastado do texto.
        this._pill.height = vertical ? -1 : thickness - 2 * this._settings.get_int('margin') * scale;
        if (vertical || iconOnly) {
            this.actor.width = -1;
            return;
        }

        const lengths = boxes.map(panelBox => panelBox.get_children().reduce((sum, child) => {
            if (!child.visible || child === this.actor)
                return sum;
            return sum + child.get_preferred_width(thickness)[1];
        }, 0));
        const index = boxes.indexOf(box);
        const [left, center, right] = lengths;
        let free;
        if (index === 1) {
            free = panelLength - 2 * Math.max(left, right) - 2 * BOX_GAP - center;
        } else {
            const opposite = index === 0 ? right : left;
            const limit = center > 0
                ? (panelLength - center) / 2 - BOX_GAP
                : panelLength - opposite - BOX_GAP;
            free = limit - lengths[index];
        }

        // A segunda cópia nunca tem largura fixa, então serve para medir o texto.
        const measure = this._copies[1];
        for (const label of [measure.first, measure.sep, measure.second])
            label.ensure_style();
        this._textWidth = Math.ceil(measure.box.get_preferred_width(-1)[1]);
        const chrome = this._totalWidth(0);
        const available = Math.max(MIN_TEXT_WIDTH, Math.floor(free - chrome - SAFETY_MARGIN));
        const maximum = this._settings.get_int('max-width');
        const width = Math.min(this._textWidth, available, maximum || Infinity);
        const scrolling = this._textWidth > width;
        // Largura explícita: não depende do cache de layout da música anterior.
        this.actor.width = this._totalWidth(width);
        if (width === this._width && scrolling === this._scrolling)
            return;

        this._width = width;
        this._scrolling = scrolling;
        this._viewport.width = width;
        this._restartScroll();
        // Redesenha o painel inteiro para não sobrar "remendo" da faixa anterior.
        this._outline.queue_repaint();
        Main.panel.queue_redraw();
    }

    /** Largura do indicador para um texto com a largura informada. */
    _totalWidth(textWidth) {
        const pillNode = this._content.get_theme_node();
        const content = textWidth + (this._icon.visible
            ? this._icon.get_preferred_width(-1)[1] + pillNode.get_length('spacing') : 0);
        const [, pillWidth] = pillNode.adjust_preferred_width(content, content);
        const [, total] = this._button.get_theme_node()
            .adjust_preferred_width(pillWidth, pillWidth);
        return Math.ceil(total);
    }

    _createCopy() {
        const box = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER});
        const first = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        const sep = new St.Label({style_class: 'trackline-separator',
            y_align: Clutter.ActorAlign.CENTER});
        const second = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        for (const label of [first, sep, second]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            box.add_child(label);
        }
        return {box, first, sep, second};
    }

    _preset() {
        return getPreset(this._settings.get_string('preset'));
    }

    _findApp() {
        const appSystem = Shell.AppSystem.get_default();
        return APP_IDS.map(id => appSystem.lookup_app(id)).find(app => app) ?? null;
    }

    _queueSync() {
        if (this._settleId)
            GLib.source_remove(this._settleId);
        this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, METADATA_SETTLE, () => {
            this._settleId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _sync() {
        const app = this._findApp();
        const metadata = this._proxy?.get_cached_property('Metadata')?.recursiveUnpack() ?? {};
        const title = cleanText(metadata['xesam:title']);
        const artist = (metadata['xesam:artist'] ?? []).map(cleanText).filter(name => name).join(', ');
        const visible = Boolean(this._proxy?.g_name_owner);

        this._syncPlayback(metadata, title);
        const state = this._pauseState(visible);
        this.actor.visible = visible && state.visible;
        this._pill.opacity = state.opacity;
        this._setGray(state.gray);
        this._icon.gicon = state.pauseIcon ? this._pauseGicon : app?.get_icon() ?? null;
        if (state.pauseIcon)
            this._icon.add_style_class_name('pause');
        else
            this._icon.remove_style_class_name('pause');
        this._icon.style = state.pauseIcon ? `color: ${this._preset().title};` : '';
        this._collapsed = state.collapsed;
        this._pauseIcon = state.pauseIcon;
        const holdChanged = state.hold !== this._hold;
        this._hold = state.hold;

        const text = JSON.stringify([title, artist]);
        if (text !== this._text) {
            this._text = text;
            this._label = [title, artist].filter(part => part).join(' – ');
            this._applyText(title, artist);
            this._button.accessible_name = this._label || 'Now playing';
            this._width = 0; // força o recálculo e reinicia a rolagem
        } else if (holdChanged) {
            this._restartScroll();
        }

        if (visible)
            this._startTick();
        else
            this._stopTick();
        this._onChanged?.();
    }

    /** Como o indicador deve aparecer, de acordo com o estado de reprodução. */
    _pauseState(hasPlayer) {
        const state = {visible: true, opacity: 255, gray: false, collapsed: false,
            pauseIcon: false, hold: false};
        if (this._playing || !hasPlayer) {
            this._clearPauseTimer();
            this._pauseExpired = false;
            return state;
        }

        const mode = this._settings.get_string('when-paused');
        state.hold = this._settings.get_boolean('pause-stop-scroll');
        if (mode !== 'hide-delay')
            this._clearPauseTimer();
        switch (mode) {
        case 'hide':
            state.visible = false;
            break;
        case 'hide-delay':
            this._armPauseTimer();
            state.visible = !this._pauseExpired;
            break;
        case 'dim':
            state.opacity = 170;
            break;
        case 'dim-strong':
            state.opacity = 90;
            break;
        case 'gray':
            state.gray = true;
            state.opacity = 200;
            break;
        case 'icon':
            state.collapsed = true;
            break;
        case 'pause-icon':
            state.pauseIcon = true;
            break;
        }
        return state;
    }

    _armPauseTimer() {
        if (this._pauseTimerId || this._pauseExpired)
            return;

        const seconds = Math.max(this._settings.get_int('pause-hide-delay'), 1);
        this._pauseTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._pauseTimerId = 0;
            this._pauseExpired = true;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearPauseTimer() {
        if (this._pauseTimerId) {
            GLib.source_remove(this._pauseTimerId);
            this._pauseTimerId = 0;
        }
    }

    _setGray(gray) {
        const has = Boolean(this._pill.get_effect('gray'));
        if (gray && !has)
            this._pill.add_effect_with_name('gray', new Clutter.DesaturateEffect({factor: 1}));
        else if (!gray && has)
            this._pill.remove_effect_by_name('gray');
    }

    _applyText(title, artist) {
        const preset = this._preset();
        const format = this._settings.get_string('text-format');
        const song = {text: title || 'Now playing', color: preset.title, weight: 'bold'};
        const singer = {text: artist, color: preset.artist, weight: 'normal'};
        const parts = ({
            'title-artist': [song, singer],
            'artist-title': [singer, song],
            'title': [song],
            'artist': [artist ? singer : song],
        }[format] ?? [song]).filter(part => part.text);

        const separator = getSeparator(this._settings.get_string('separator'));
        const glyph = separator.id === 'none' ? '' : separator.id;
        const size = separator.size ? `font-size: ${separator.size}em;` : '';
        const sepStyle = `color: ${withAlpha(preset.artist, 0.65)}; ${size}`;
        for (const copy of this._copies) {
            [copy.first, copy.second].forEach((label, i) => {
                const part = parts[i];
                label.visible = Boolean(part);
                label.text = part?.text ?? '';
                label.style = part ? `color: ${part.color}; font-weight: ${part.weight};` : '';
            });
            copy.sep.visible = parts.length > 1;
            copy.sep.text = glyph;
            copy.sep.style = sepStyle;
        }
    }

    _syncPlayback(metadata, title) {
        const playing = this._proxy?.get_cached_property('PlaybackStatus')?.unpack() === 'Playing';
        // Congela a posição estimada antes de trocar o estado.
        this._setPosition(this._currentPosition());
        this._playing = playing;

        const key = metadata['mpris:trackid'] || title;
        this._length = Number(metadata['mpris:length'] ?? 0);
        if (key !== this._trackKey) {
            this._trackKey = key;
            this._setPosition(0);
        }
        this._pollPosition();
    }

    _setPosition(position) {
        this._position = position;
        this._positionAt = GLib.get_monotonic_time();
    }

    /** Posição em microssegundos, interpolada entre as consultas. */
    _currentPosition() {
        const elapsed = this._playing ? GLib.get_monotonic_time() - this._positionAt : 0;
        return this._position + elapsed;
    }

    _pollPosition() {
        if (!this._proxy?.g_name_owner)
            return;

        const key = this._trackKey;
        Gio.DBus.session.call(BUS_NAME, OBJECT_PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
            null, Gio.DBusCallFlags.NO_AUTO_START, -1, this._cancellable, (bus, result) => {
                let position;
                try {
                    [position] = bus.call_finish(result).recursiveUnpack();
                } catch {
                    return; // O player foi fechado ou a extensão foi desativada
                }
                // Algumas versões do player sempre informam 0: nesse caso,
                // vale a estimativa pelo relógio.
                this._hasPosition ||= position > 0;
                if (this._hasPosition && key === this._trackKey)
                    this._setPosition(position);
            });
    }

    _startTick() {
        this._updateProgress();
        if (this._tickId)
            return;

        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK, () => {
            if (++this._ticks % POLL_EVERY === 0)
                this._pollPosition();
            this._updateProgress();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _updateProgress() {
        const progress = this._length > 0
            ? Math.min(Math.max(this._currentPosition() / Math.max(this._length - this._settings.get_int('end-lead') * 100000, 1), 0), 1)
            : 0;
        if (progress === this._progress)
            return;

        this._progress = progress;
        this._outline.queue_repaint();
    }

    _drawOutline(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const thickness = this._settings.get_int('line-width');
        const preset = this._preset();
        const [r, g, b, a] = parseColor(preset.progress);
        const [br, bg, bb, ba] = parseColor(preset.background);
        const inset = (thickness / 2 + 0.5) * scale;
        const path = () => roundedPath(cr, inset, inset,
            width - 2 * inset, height - 2 * inset);
        const stroke = (alpha, fraction) => {
            const length = path();
            cr.setDash(fraction < 1 ? [length * fraction, length] : [], 0);
            cr.setLineWidth(thickness * scale);
            cr.setSourceRGBA(r, g, b, alpha);
            cr.stroke();
        };

        cr.setLineCap(Cairo.LineCap.ROUND);
        const boost = this._button.pressed ? 0.12 : this._button.hover ? 0.06 : 0;
        path();
        cr.setSourceRGBA(br, bg, bb, Math.min(ba + boost, 1));
        cr.fill();
        if (this._settings.get_boolean('show-progress')) {
            stroke(a * 0.2, 1); // trilho
            if (this._progress > 0)
                stroke(a, this._progress);
        }
        cr.$dispose();
    }

    _stopScroll() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        this._track.remove_all_transitions();
        this._track.translation_x = 0;
    }

    _restartScroll() {
        this._stopScroll();
        const animate = St.Settings.get().enable_animations && !this._hold &&
            this._settings.get_string('long-text') === 'scroll';
        this._copies[1].box.visible = this._scrolling && animate;
        // Sem animações, usa reticências no lugar da rolagem.
        const ellipsize = this._scrolling && !animate;
        const {box, first, sep, second} = this._copies[0];
        for (const label of [first, sep, second]) {
            label.clutter_text.ellipsize = ellipsize
                ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.NONE;
        }
        box.width = ellipsize ? this._width : -1;
        if (this._scrolling && animate && this._viewport.mapped)
            this._queueScroll();
    }

    _queueScroll() {
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._settings.get_int('scroll-pause') * 1000, () => {
            this._timeoutId = 0;
            const distance = this._textWidth + LOOP_GAP;
            this._track.ease({
                translation_x: -distance,
                duration: Math.round(distance / this._settings.get_int('scroll-speed') * 1000),
                mode: Clutter.AnimationMode.LINEAR,
                onComplete: () => {
                    this._track.translation_x = 0;
                    this._queueScroll();
                },
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _run(action) {
        const method = {playpause: 'PlayPause', next: 'Next', previous: 'Previous'}[action];
        if (method) {
            this._call(PLAYER_IFACE, method);
        } else if (action === 'raise') {
            this._activate();
        } else if (action === 'prefs') {
            this._openPreferences();
        } else if (action === 'copy') {
            if (this._label)
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._label);
        }
    }

    _call(iface, method, parameters = null) {
        Gio.DBus.session.call(BUS_NAME, OBJECT_PATH, iface, method, parameters, null,
            Gio.DBusCallFlags.NO_AUTO_START, -1, null, null);
    }

    /** Com clique duplo configurado, o simples espera para saber se vem outro. */
    _leftClick() {
        if (this._clickTimerId) {
            GLib.source_remove(this._clickTimerId);
            this._clickTimerId = 0;
            this._run(this._settings.get_string('double-click'));
            return;
        }

        let delay = 400; // padrão do GTK
        try {
            delay = Clutter.Settings.get_default().double_click_time || delay;
        } catch {
            // Versões do Shell sem Clutter.Settings: fica o padrão.
        }
        this._clickTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._clickTimerId = 0;
            this._run(this._settings.get_string('left-click'));
            return GLib.SOURCE_REMOVE;
        });
    }

    _onScroll(event) {
        const action = this._settings.get_string('scroll-action');
        if (action === 'none')
            return Clutter.EVENT_PROPAGATE;

        // steps > 0: rolou para cima; steps < 0: para baixo.
        let steps = 0;
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.UP) {
            steps = 1;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            steps = -1;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            // Touchpad: acumula os deltas até completar um "clique" da roda.
            const [, dy] = event.get_scroll_delta();
            this._scrollAccum += dy;
            if (Math.abs(this._scrollAccum) >= 1) {
                steps = -Math.sign(this._scrollAccum);
                this._scrollAccum = 0;
                const now = GLib.get_monotonic_time();
                // Um gesto longo não deve pular várias faixas de uma vez.
                if (action === 'track' && now - this._lastSmoothScroll < 350000)
                    return Clutter.EVENT_STOP;
                this._lastSmoothScroll = now;
            }
        } else {
            return Clutter.EVENT_PROPAGATE;
        }

        if (!steps)
            return Clutter.EVENT_STOP;
        if (this._settings.get_boolean('scroll-invert'))
            steps = -steps;

        if (action === 'track')
            this._run(steps > 0 ? 'next' : 'previous');
        else if (action === 'volume')
            this._changeVolume(steps * VOLUME_STEP);
        else if (action === 'seek')
            this._call(PLAYER_IFACE, 'Seek', new GLib.Variant('(x)', [steps * SEEK_STEP]));
        return Clutter.EVENT_STOP;
    }

    /** Fluxo de áudio do player no mixer do sistema (o serviço MPRIS pode ignorar Volume). */
    _mediaStream() {
        if (!this._mixer) {
            this._mixer = new Gvc.MixerControl({name: 'Trackline'});
            this._mixer.open();
            return null; // ainda conectando; esta rolagem usa o MPRIS
        }
        return this._mixer.get_streams().find(stream =>
            /spotify/i.test(`${stream.name} ${stream.description}`)) ?? null;
    }

    _changeVolume(delta) {
        let volume;
        const stream = this._mediaStream();
        if (stream) {
            const max = this._mixer.get_vol_max_norm();
            volume = Math.min(Math.max(stream.volume / max + delta, 0), 1);
            stream.volume = Math.round(volume * max);
            stream.push_volume();
        } else {
            const current = this._proxy?.get_cached_property('Volume')?.unpack() ?? 1;
            volume = Math.min(Math.max(current + delta, 0), 1);
            // Atualiza o cache na hora para que várias rolagens seguidas somem.
            this._proxy?.set_cached_property('Volume', new GLib.Variant('d', volume));
            this._call('org.freedesktop.DBus.Properties', 'Set',
                new GLib.Variant('(ssv)', [PLAYER_IFACE, 'Volume', new GLib.Variant('d', volume)]));
        }
        try {
            const name = volume === 0 ? 'muted' : volume < 0.34 ? 'low'
                : volume < 0.67 ? 'medium' : 'high';
            Main.osdWindowManager.show(-1,
                new Gio.ThemedIcon({name: `audio-volume-${name}-symbolic`}), null, volume);
        } catch {
            // O OSD é só um extra; a API muda entre versões do Shell.
        }
    }

    _activate() {
        Main.overview.hide();
        const app = this._findApp();
        const [window] = app?.get_windows() ?? [];
        if (window) {
            Main.activateWindow(window);
            return;
        }
        // Sem janela (ex.: minimizado na bandeja): pede ao player para aparecer.
        Gio.DBus.session.call(BUS_NAME, OBJECT_PATH, 'org.mpris.MediaPlayer2', 'Raise',
            null, null, Gio.DBusCallFlags.NO_AUTO_START, -1, null, null);
        app?.activate();
    }
}
