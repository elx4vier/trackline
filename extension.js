// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {TracklineController} from './indicator.js';

export default class TracklineExtension extends Extension {
    enable() {
        this._layoutId = 0;
        this._settings = this.getSettings();
        this._indicator = new TracklineController(
            this._settings, () => this.openPreferences());
        this._indicator.place();

        // Reposiciona e redimensiona quando o painel muda.
        Main.panel.connectObject('notify::allocation', () => this._queueLayout(), this);
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]) {
            box.connectObject(
                'notify::allocation', () => this._queueLayout(),
                'child-added', () => this._queueLayout(),
                'child-removed', () => this._queueLayout(),
                this);
        }
        this._settings.connectObject('changed', () => this._queueLayout(), this);
        // A simple-taskbar reordena itens sem sinal na caixa; a mudança só
        // aparece na alocação do próprio indicador.
        this._indicator.actor.connectObject(
            'notify::allocation', () => this._queueLayout(), this);
        this._indicator.enable(() => this._queueLayout());
    }

    disable() {
        Main.panel.disconnectObject(this);
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox])
            box.disconnectObject(this);
        if (this._layoutId) {
            GLib.source_remove(this._layoutId);
            this._layoutId = 0;
        }
        this._indicator.actor.disconnectObject(this);
        this._indicator.destroy();
        this._indicator = null;
        this._settings.disconnectObject(this);
        this._settings = null;
    }

    _queueLayout() {
        if (this._layoutId)
            return;

        this._layoutId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._layoutId = 0;
            this._indicator.place();
            this._indicator.fit();
            return GLib.SOURCE_REMOVE;
        });
    }
}
