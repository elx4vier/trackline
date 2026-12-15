// SPDX-License-Identifier: GPL-2.0-or-later
//
// Visuais prontos e separadores. Compartilhado entre a extensão (shell) e as
// preferências, então não importa nada de gi://St ou do shell.

export const DEFAULT_PRESET = 'classic';

// name = texto em inglês (traduzido nas preferências).
export const PRESETS = {
    classic: {
        name: 'Classic',
        title: '#ffffff', artist: '#8cff75',
        progress: 'rgba(255,255,255,0.85)', background: 'rgba(255,255,255,0.06)',
    },
    green: {
        name: 'Vibrant green',
        title: '#ffffff', artist: '#1ed760',
        progress: '#1ed760', background: 'rgba(30,215,96,0.14)',
    },
    neon: {
        name: 'Neon',
        title: '#ffffff', artist: '#ff5ce1',
        progress: '#00e5ff', background: 'rgba(0,229,255,0.10)',
    },
    sunset: {
        name: 'Sunset',
        title: '#fff1e6', artist: '#ffb347',
        progress: '#ff6b6b', background: 'rgba(255,107,107,0.14)',
    },
    ocean: {
        name: 'Ocean',
        title: '#e8f6ff', artist: '#7fd6ff',
        progress: '#4cc9f0', background: 'rgba(76,201,240,0.14)',
    },
    aurora: {
        name: 'Aurora',
        title: '#f4edff', artist: '#c4a3ff',
        progress: '#a78bfa', background: 'rgba(167,139,250,0.16)',
    },
    gold: {
        name: 'Gold',
        title: '#fff7d6', artist: '#ffd166',
        progress: '#ffd166', background: 'rgba(255,209,102,0.12)',
    },
    minimal: {
        name: 'Minimal',
        title: '#ffffff', artist: 'rgba(255,255,255,0.6)',
        progress: 'rgba(255,255,255,0.7)', background: 'rgba(255,255,255,0)',
    },
    graphite: {
        name: 'Graphite',
        title: '#f2f2f2', artist: '#a8a8a8',
        progress: '#f2f2f2', background: 'rgba(0,0,0,0.45)',
    },
};

export const getPreset = id => PRESETS[id] ?? PRESETS[DEFAULT_PRESET];

// size = tamanho relativo do glifo, para símbolos grandes não pesarem no texto.
export const SEPARATORS = [
    {id: '•', name: 'Dot'},
    {id: '·', name: 'Middle dot'},
    {id: '–', name: 'En dash'},
    {id: '—', name: 'Em dash'},
    {id: '|', name: 'Bar'},
    {id: '◆', name: 'Diamond', size: 0.65},
    {id: '✦', name: 'Sparkle', size: 0.8},
    {id: '♪', name: 'Note', size: 0.9},
    {id: '❯', name: 'Chevron', size: 0.8},
    {id: '»', name: 'Double chevron'},
    {id: '/', name: 'Slash'},
    {id: '~', name: 'Wave'},
    {id: 'none', name: 'Space only'},
];

export const getSeparator = id => SEPARATORS.find(item => item.id === id) ?? {id, name: id};
