// The three looks. Same type system and motion, different ink, paper and light.
// Each look has 6 palettes ([ground, ink1, ink2, ink3]) that rotate slide to slide,
// and a matching accent for highlights.

export const FONTS = [
  ['Fraunces', 'Fraunces.ttf', { weight: '100 900' }],
  ['Fraunces', 'Fraunces-Italic.ttf', { weight: '100 900', style: 'italic' }],
  ['Instrument Serif', 'InstrumentSerif-Regular.ttf', {}],
  ['Instrument Serif', 'InstrumentSerif-Italic.ttf', { style: 'italic' }],
  ['Bricolage Grotesque', 'BricolageGrotesque.ttf', { weight: '200 800' }],
  ['Inter Tight', 'InterTight.ttf', { weight: '100 900' }],
  ['Archivo', 'Archivo.ttf', { weight: '100 900' }],
];

export async function loadFonts(base) {
  await Promise.all(FONTS.map(async ([fam, file, d]) => {
    const src = (window.__FONT_DATA && window.__FONT_DATA[file]) || `${base}${file}`;
    const f = new FontFace(fam, `url(${src})`, d); await f.load(); document.fonts.add(f);
  }));
}

export const LOOKS = {
  paper: {
    id: 0, name: 'Warm paper', ink: '#1B1915', sub: 'rgba(27,25,21,.64)', faint: 'rgba(27,25,21,.12)', blend: 'multiply',
    display: { family: 'Fraunces', weight: 560 }, em: { family: 'Fraunces', weight: 400, style: 'italic' },
    body: { family: 'Inter Tight', weight: 500 }, label: { family: 'Inter Tight', weight: 650 },
    palettes: [
      ['#F3ECE1', '#FF8A5C', '#FFC85C', '#F7A3C0'], ['#F1ECE2', '#6E8BFF', '#9FD3FF', '#C8B6FF'],
      ['#EFEBDF', '#4FB37C', '#C9E37A', '#7FD1C2'], ['#F4EBE6', '#FF6F91', '#FFB199', '#FFD36E'],
      ['#EEEDE6', '#5AC8FA', '#7AE0B8', '#B7A4FF'], ['#F3EDE0', '#E9A23B', '#F2785C', '#9DC08B'],
    ],
    accents: ['#FF9B6B', '#8FA6FF', '#9BDB8A', '#FF8FA8', '#7FD3F7', '#F2B256'],
  },
  midnight: {
    id: 1, name: 'Midnight cinema', ink: '#F6F3FF', sub: 'rgba(246,243,255,.82)', faint: 'rgba(255,255,255,.12)', blend: 'screen', glow: true,
    display: { family: 'Bricolage Grotesque', weight: 780 }, em: { family: 'Instrument Serif', weight: 400, style: 'italic' },
    body: { family: 'Inter Tight', weight: 450 }, label: { family: 'Inter Tight', weight: 600 },
    palettes: [
      ['#07060C', '#FF5A36', '#B2236F', '#FFB347'], ['#06070D', '#5B4BFF', '#18B5FF', '#C04BFF'],
      ['#05090A', '#1ED99B', '#0F7BFF', '#D4FF4F'], ['#0A0608', '#FF3D7F', '#7A2BFF', '#FF9E3D'],
      ['#04080D', '#00C2FF', '#4D5BFF', '#00FFC6'], ['#0B0805', '#FFB000', '#FF4D00', '#C0FF3E'],
    ],
    accents: ['#FF7A45', '#7C6BFF', '#2EE6A6', '#FF4F8B', '#29CFFF', '#FFC23D'],
  },
  riso: {
    id: 2, name: 'Riso print', ink: '#1D3A8A', sub: 'rgba(29,58,138,.72)', faint: 'rgba(29,58,138,.14)', blend: 'multiply', riso: true,
    display: { family: 'Archivo', weight: 900, scale: 0.84 }, em: { family: 'Fraunces', weight: 500, style: 'italic' },
    body: { family: 'Archivo', weight: 520 }, label: { family: 'Archivo', weight: 800 },
    palettes: [
      ['#F4F0E6', '#FF4FA3', '#2C5BD8', '#FFD23F'], ['#F4F0E6', '#FF7A30', '#2C5BD8', '#FF4FA3'],
      ['#F4F0E6', '#18A66B', '#FF4FA3', '#2C5BD8'], ['#F4F0E6', '#FFD23F', '#FF4FA3', '#18A66B'],
      ['#F4F0E6', '#2C5BD8', '#FF7A30', '#FFD23F'], ['#F4F0E6', '#FF4FA3', '#18A66B', '#FF7A30'],
    ],
    accents: ['#FF4FA3', '#FF7A30', '#FFD23F', '#18A66B', '#FF4FA3', '#FF7A30'],
  },
};
