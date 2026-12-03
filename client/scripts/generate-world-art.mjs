import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const worldsDir = path.resolve(__dirname, '../public/worlds');
const stepsDir = path.resolve(__dirname, '../public/steps');
fs.mkdirSync(worldsDir, { recursive: true });
fs.mkdirSync(stepsDir, { recursive: true });

const SCENES = {
  'midnight-train': {
    sky: ['#090517', '#1e1042', '#4c1d95'],
    glow: '#e879f9',
    accent: '#fbbf24',
    motif: `
      <circle cx="675" cy="76" r="56" fill="#e879f9" opacity="0.16" filter="url(#blur24)"/>
      <circle cx="675" cy="76" r="24" fill="#fef3c7" opacity="0.92"/>
      <circle cx="664" cy="70" r="22" fill="#251352"/>
      <rect x="44" y="136" width="712" height="148" rx="18" fill="#150d2b" stroke="#c084fc" stroke-opacity="0.35" stroke-width="2"/>
      <rect x="78" y="168" width="114" height="72" rx="10" fill="#fbbf24" opacity="0.85"/>
      <rect x="212" y="168" width="114" height="72" rx="10" fill="#f59e0b" opacity="0.72"/>
      <rect x="346" y="168" width="114" height="72" rx="10" fill="#fde68a" opacity="0.8"/>
    `
  },
  'late-night-cab': {
    sky: ['#070718', '#1f0d38', '#4a0e4e'],
    glow: '#fb7185',
    accent: '#38bdf8',
    motif: `
      <ellipse cx="400" cy="306" rx="185" ry="22" fill="#000" opacity="0.65" filter="url(#blur12)"/>
      <path d="M238 242 L288 182 Q308 166 400 166 Q492 166 512 182 L562 242 Z" fill="#18102d" stroke="#f472b6" stroke-opacity="0.45" stroke-width="2"/>
      <rect x="242" y="248" width="58" height="14" rx="7" fill="#fb7185"/>
      <rect x="500" y="248" width="58" height="14" rx="7" fill="#fb7185"/>
    `
  },
  'office-overtime': {
    sky: ['#070514', '#1f0c3a', '#4c1147'],
    glow: '#fbbf24',
    accent: '#e879f9',
    motif: `
      <defs>
        <linearGradient id="glassCol" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#191033" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#090614" stop-opacity="0.98"/>
        </linearGradient>
        <linearGradient id="deskWarm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.95"/>
          <stop offset="55%" stop-color="#f59e0b" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#9a3412" stop-opacity="0.3"/>
        </linearGradient>
      </defs>
      <!-- Rain-lit night skyline bokeh outside Floor 14 panoramic glass -->
      <circle cx="110" cy="140" r="36" fill="#e879f9" opacity="0.22" filter="url(#blur24)"/>
      <circle cx="240" cy="185" r="24" fill="#38bdf8" opacity="0.22" filter="url(#blur12)"/>
      <circle cx="670" cy="130" r="42" fill="#f472b6" opacity="0.2" filter="url(#blur24)"/>
      <circle cx="580" cy="210" r="26" fill="#fbbf24" opacity="0.2" filter="url(#blur12)"/>
      <!-- Distant skyscrapers with softly lit clusters -->
      <rect x="35" y="125" width="74" height="295" fill="#0d081d" opacity="0.88"/>
      <rect x="128" y="96" width="92" height="324" fill="#120b28" opacity="0.88"/>
      <rect x="576" y="102" width="102" height="318" fill="#110a26" opacity="0.88"/>
      <rect x="694" y="142" width="84" height="278" fill="#0c071b" opacity="0.88"/>
      <g fill="#fde68a" opacity="0.45">
        <rect x="55" y="160" width="14" height="8" rx="1"/><rect x="75" y="185" width="14" height="8" rx="1"/>
        <rect x="150" y="140" width="16" height="10" rx="1"/><rect x="178" y="176" width="16" height="10" rx="1"/>
        <rect x="602" y="148" width="16" height="10" rx="1"/><rect x="634" y="192" width="16" height="10" rx="1"/>
      </g>
      <!-- Floor 14 Glass Corner Framing + Mullions -->
      <rect x="208" y="34" width="384" height="330" rx="12" fill="url(#glassCol)" stroke="#c084fc" stroke-opacity="0.32" stroke-width="2"/>
      <line x1="336" y1="34" x2="336" y2="364" stroke="#e879f9" stroke-opacity="0.18" stroke-width="2"/>
      <line x1="464" y1="34" x2="464" y2="364" stroke="#e879f9" stroke-opacity="0.18" stroke-width="2"/>
      <!-- Warm Brass Pendant + Golden Pool over Conference Table -->
      <ellipse cx="400" cy="186" rx="145" ry="96" fill="#fbbf24" opacity="0.28" filter="url(#blur24)"/>
      <line x1="400" y1="34" x2="400" y2="108" stroke="#fde68a" stroke-width="2"/>
      <path d="M352 108 L448 108 L430 132 L370 132 Z" fill="#fef08a"/>
      <polygon points="370,132 430,132 515,274 285,274" fill="url(#deskWarm)" opacity="0.32"/>
      <!-- Sleek glossy conference table + coffee mugs + glowing laptop -->
      <path d="M250 278 L550 278 L585 335 L215 335 Z" fill="#170e2e" stroke="#fbbf24" stroke-opacity="0.35"/>
      <polygon points="354,264 422,264 416,282 360,282" fill="#38bdf8" opacity="0.55"/>
      <rect x="356" y="278" width="64" height="5" rx="2" fill="#e0f2fe" opacity="0.8"/>
      <!-- Silhouettes of two lingering colleagues by window -->
      <circle cx="312" cy="184" r="14" fill="#090514"/>
      <path d="M286 278 Q294 206 314 206 Q336 206 340 278 Z" fill="#090514"/>
      <circle cx="486" cy="188" r="13" fill="#090514"/>
      <path d="M462 278 Q468 208 486 208 Q506 208 512 278 Z" fill="#090514"/>
      <!-- Reflections on table glass -->
      <ellipse cx="400" cy="306" rx="120" ry="12" fill="#fbbf24" opacity="0.18" filter="url(#blur8)"/>
      <!-- Rain streaks -->
      <g stroke="#bae6fd" stroke-width="1.2" opacity="0.18">
        <line x1="255" y1="62" x2="236" y2="132"/><line x1="518" y1="54" x2="498" y2="128"/>
        <line x1="720" y1="48" x2="698" y2="122"/>
      </g>
    `
  },
  'wedding-guest': {
    sky: ['#1e0426', '#5e0e43', '#7c2d12'],
    glow: '#fbbf24',
    accent: '#fb7185',
    motif: `
      <!-- Soft warm palace terrace glow & bokeh lanterns -->
      <ellipse cx="400" cy="175" rx="260" ry="115" fill="#f59e0b" opacity="0.26" filter="url(#blur24)"/>
      <circle cx="140" cy="110" r="22" fill="#fb7185" opacity="0.28" filter="url(#blur12)"/>
      <circle cx="660" cy="115" r="26" fill="#fde047" opacity="0.26" filter="url(#blur12)"/>
      <!-- Overhead golden fairy-light canopy strands -->
      <g fill="none" stroke="#fde047" stroke-width="1.8" opacity="0.65">
        <path d="M0 32 Q200 135 400 44 Q600 135 800 32"/>
        <path d="M0 68 Q200 165 400 76 Q600 165 800 68" stroke="#fb7185" opacity="0.5"/>
      </g>
      <g fill="#fef08a">
        <circle cx="95" cy="70" r="5"/><circle cx="185" cy="84" r="6"/><circle cx="290" cy="72" r="5"/>
        <circle cx="400" cy="44" r="6"/><circle cx="510" cy="72" r="5"/><circle cx="615" cy="84" r="6"/><circle cx="705" cy="70" r="5"/>
      </g>
      <!-- Marigold & floral palace archway silhouettes -->
      <path d="M210 328 L210 156 Q400 72 590 156 L590 328" fill="none" stroke="#f59e0b" stroke-width="12" opacity="0.38"/>
      <path d="M210 328 L210 156 Q400 72 590 156 L590 328" fill="none" stroke="#fb7185" stroke-width="3" opacity="0.8"/>
      <!-- Warm candle lanterns & champagne table -->
      <rect y="324" width="800" height="96" fill="#12061b"/>
      <ellipse cx="400" cy="332" rx="180" ry="18" fill="#fbbf24" opacity="0.22" filter="url(#blur12)"/>
      <circle cx="295" cy="276" r="14" fill="#fbbf24" opacity="0.72" filter="url(#blur8)"/>
      <circle cx="505" cy="276" r="14" fill="#fb7185" opacity="0.72" filter="url(#blur8)"/>
      <!-- Two figures sharing a quiet toast under arch -->
      <circle cx="352" cy="222" r="16" fill="#1b0724"/>
      <path d="M322 324 Q330 244 352 244 Q376 244 382 324 Z" fill="#1b0724"/>
      <circle cx="446" cy="226" r="15" fill="#2a0a2e"/>
      <path d="M416 324 Q422 246 446 246 Q470 246 476 324 Z" fill="#2a0a2e"/>
    `
  },
  'monsoon-cafe': {
    sky: ['#041b1b', '#0f2842', '#2b0f54'],
    glow: '#f59e0b',
    accent: '#34d399',
    motif: `
      <!-- Warm candlelit Mumbai cafe interior vs rainy neon glass outside -->
      <ellipse cx="535" cy="200" rx="170" ry="110" fill="#fbbf24" opacity="0.26" filter="url(#blur24)"/>
      <rect x="64" y="48" width="672" height="296" rx="22" fill="#091321" stroke="#34d399" stroke-opacity="0.38" stroke-width="2.5"/>
      <!-- Rain-streaked glass panes (left) -->
      <rect x="92" y="76" width="292" height="240" rx="12" fill="#0d2236"/>
      <circle cx="170" cy="165" r="34" fill="#f472b6" opacity="0.35" filter="url(#blur12)"/>
      <circle cx="285" cy="145" r="38" fill="#38bdf8" opacity="0.32" filter="url(#blur12)"/>
      <circle cx="230" cy="230" r="24" fill="#34d399" opacity="0.28" filter="url(#blur12)"/>
      <g stroke="#bae6fd" stroke-width="1.6" opacity="0.36">
        <line x1="138" y1="90" x2="112" y2="180"/><line x1="218" y1="88" x2="192" y2="185"/>
        <line x1="308" y1="96" x2="282" y2="190"/><line x1="185" y1="200" x2="158" y2="295"/>
        <line x1="335" y1="190" x2="308" y2="285"/>
      </g>
      <!-- Cozy amber espresso table (right) -->
      <rect x="408" y="76" width="300" height="240" rx="12" fill="#2c1406" opacity="0.92"/>
      <line x1="558" y1="76" x2="558" y2="132" stroke="#fde68a" stroke-width="2"/>
      <path d="M518 132 L598 132 L578 162 L538 162 Z" fill="#fbbf24"/>
      <ellipse cx="558" cy="215" rx="95" ry="65" fill="#f59e0b" opacity="0.28" filter="url(#blur24)"/>
      <!-- Wooden corner table + two steaming cups + candle -->
      <rect x="456" y="276" width="204" height="14" rx="7" fill="#78350f"/>
      <path d="M492 246 L532 246 L526 276 L498 276 Z" fill="#fef3c7"/>
      <path d="M586 246 L626 246 L620 276 L592 276 Z" fill="#fde68a"/>
      <ellipse cx="558" cy="264" rx="7" ry="12" fill="#fef08a"/>
      <path d="M506 234 Q498 214 510 198 M602 234 Q610 214 598 198" stroke="#fde68a" stroke-width="2.5" fill="none" stroke-linecap="round" opacity="0.82"/>
    `
  },
  'haunted-haveli': {
    sky: ['#08060d', '#2b0916', '#520c14'],
    glow: '#ef4444',
    accent: '#fbbf24',
    motif: `
      <circle cx="640" cy="84" r="36" fill="#fef2f2" opacity="0.9"/>
      <circle cx="640" cy="84" r="78" fill="#ef4444" opacity="0.2" filter="url(#blur24)"/>
      <!-- Swirling courtyard night fog -->
      <ellipse cx="400" cy="322" rx="340" ry="38" fill="#f87171" opacity="0.14" filter="url(#blur24)"/>
      <!-- Ornate sandstone palace facade & chhatri domes -->
      <path d="M110 340 L110 158 L175 112 L240 158 L240 132 L400 66 L560 132 L560 158 L625 112 L690 158 L690 340 Z" fill="#0c0612" stroke="#f87171" stroke-opacity="0.38" stroke-width="2"/>
      <!-- Glowing crimson arched entrance & warm jharokha lanterns -->
      <path d="M336 340 L336 226 Q400 162 464 226 L464 340 Z" fill="#b91c1c" opacity="0.55"/>
      <path d="M352 340 L352 238 Q400 184 448 238 L448 340 Z" fill="#ef4444" opacity="0.48" filter="url(#blur8)"/>
      <path d="M168 226 Q196 188 224 226 L224 270 L168 270 Z" fill="#fbbf24" opacity="0.88"/>
      <path d="M576 226 Q604 188 632 226 L632 270 L576 270 Z" fill="#fbbf24" opacity="0.62"/>
      <!-- Mystery figure standing in archway mist -->
      <circle cx="400" cy="268" r="12" fill="#09050e"/>
      <path d="M380 340 Q386 286 400 286 Q414 286 420 340 Z" fill="#09050e"/>
    `
  },
  'hotel-reception': {
    sky: ['#160830', '#4a0d54', '#1e1b4b'],
    glow: '#e879f9',
    accent: '#fbbf24',
    motif: `
      <ellipse cx="400" cy="112" rx="140" ry="70" fill="#fbbf24" opacity="0.28" filter="url(#blur24)"/>
      <line x1="400" y1="0" x2="400" y2="72" stroke="#fde047" stroke-width="2"/>
      <path d="M310 72 L490 72 L456 116 L344 116 Z" fill="#fde047" opacity="0.85"/>
      <path d="M180 280 L180 148 Q400 92 620 148 L620 280 Z" fill="#1e0b36" stroke="#e879f9" stroke-opacity="0.35"/>
      <rect x="135" y="254" width="530" height="92" rx="12" fill="#120921" stroke="#fbbf24" stroke-opacity="0.5" stroke-width="2"/>
      <rect x="355" y="232" width="90" height="22" rx="11" fill="#fbbf24" opacity="0.85"/>
    `
  },
  'college-reunion': {
    sky: ['#0f172a', '#2e2a7c', '#5b21b6'],
    glow: '#818cf8',
    accent: '#fbbf24',
    motif: `
      <ellipse cx="400" cy="200" rx="180" ry="85" fill="#fbbf24" opacity="0.22" filter="url(#blur24)"/>
      <path d="M110 330 L110 185 L400 92 L690 185 L690 330 Z" fill="#151238" stroke="#818cf8" stroke-opacity="0.4" stroke-width="2"/>
      <circle cx="400" cy="176" r="30" fill="#fef3c7" opacity="0.9"/>
      <ellipse cx="400" cy="316" rx="56" ry="26" fill="#fb923c" opacity="0.75"/>
      <path d="M385 314 Q400 262 415 314 Z" fill="#fde047"/>
    `
  },
  'airport-encounter': {
    sky: ['#06192e', '#0e365e', '#1e1b4b'],
    glow: '#38bdf8',
    accent: '#e879f9',
    motif: `
      <ellipse cx="520" cy="155" rx="165" ry="70" fill="#38bdf8" opacity="0.26" filter="url(#blur24)"/>
      <line x1="190" y1="0" x2="190" y2="300" stroke="#7dd3fc" stroke-opacity="0.2" stroke-width="2"/>
      <line x1="400" y1="0" x2="400" y2="300" stroke="#7dd3fc" stroke-opacity="0.2" stroke-width="2"/>
      <line x1="610" y1="0" x2="610" y2="300" stroke="#7dd3fc" stroke-opacity="0.2" stroke-width="2"/>
      <path d="M225 186 L495 148 L595 104 L625 110 L565 154 L650 166 L610 182 L492 178 L325 224 L292 216 L362 182 Z" fill="#e0f2fe" opacity="0.9"/>
      <path d="M0 296 L800 296 L800 420 L0 420 Z" fill="#050c1a"/>
      <circle cx="290" cy="306" r="5" fill="#38bdf8"/><circle cx="650" cy="306" r="5" fill="#fb7185"/>
    `
  },
  'mountain-resort': {
    sky: ['#0f172a', '#115e59', '#312e81'],
    glow: '#2dd4bf',
    accent: '#fb923c',
    motif: `
      <polygon points="0,330 180,120 365,330" fill="#0b2230"/>
      <polygon points="225,330 430,85 645,330" fill="#123142"/>
      <polygon points="480,330 675,138 800,330" fill="#0b2230"/>
      <path d="M275 330 L400 142 L525 330 Z" fill="#1b1123" stroke="#fb923c" stroke-opacity="0.6" stroke-width="2.5"/>
      <rect x="366" y="238" width="68" height="62" rx="8" fill="#fb923c" opacity="0.9"/>
    `
  },
  'rainy-bus-stop': {
    sky: ['#080c1c', '#1e293b', '#4c1d95'],
    glow: '#c084fc',
    accent: '#fde047',
    motif: `
      <circle cx="165" cy="102" r="54" fill="#fde047" opacity="0.28" filter="url(#blur24)"/>
      <circle cx="165" cy="102" r="16" fill="#fef08a"/>
      <rect x="161" y="118" width="8" height="202" fill="#334155"/>
      <rect x="235" y="136" width="385" height="14" rx="7" fill="#c084fc" opacity="0.85"/>
      <rect x="280" y="166" width="295" height="118" rx="8" fill="#131c31" stroke="#e879f9" stroke-opacity="0.3"/>
      <path d="M372 222 Q415 186 458 222 Z" fill="#fb7185" opacity="0.9"/>
    `
  },
  'rooftop-party': {
    sky: ['#1e0728', '#70124d', '#111827'],
    glow: '#ec4899',
    accent: '#38bdf8',
    motif: `
      <ellipse cx="400" cy="182" rx="170" ry="75" fill="#ec4899" opacity="0.28" filter="url(#blur24)"/>
      <rect x="55" y="155" width="75" height="150" fill="#160c29"/>
      <rect x="155" y="112" width="95" height="193" fill="#21113b"/>
      <rect x="550" y="128" width="98" height="177" fill="#1c0e33"/>
      <circle cx="352" cy="238" r="14" fill="#f472b6" opacity="0.88"/>
      <circle cx="448" cy="238" r="14" fill="#38bdf8" opacity="0.88"/>
    `
  },
  'film-set-backstage': {
    sky: ['#221005', '#681e0a', '#18181b'],
    glow: '#f97316',
    accent: '#fde047',
    motif: `
      <polygon points="85,35 410,335 235,355" fill="#fde047" opacity="0.16"/>
      <polygon points="715,35 390,335 565,355" fill="#fb923c" opacity="0.18"/>
      <rect x="260" y="125" width="280" height="180" rx="14" fill="#181214" stroke="#fb923c" stroke-opacity="0.65" stroke-width="3"/>
      <rect x="285" y="148" width="230" height="134" rx="8" fill="#291720"/>
    `
  },
  'bookstore-crush': {
    sky: ['#18121b', '#4b1d06', '#1e1b4b'],
    glow: '#f59e0b',
    accent: '#f472b6',
    motif: `
      <ellipse cx="400" cy="195" rx="160" ry="90" fill="#fbbf24" opacity="0.24" filter="url(#blur24)"/>
      <rect x="115" y="65" width="570" height="275" rx="14" fill="#140d1b" stroke="#f59e0b" stroke-opacity="0.4" stroke-width="2"/>
      <line x1="145" y1="152" x2="655" y2="152" stroke="#92400e" stroke-width="5"/>
      <line x1="145" y1="238" x2="655" y2="238" stroke="#92400e" stroke-width="5"/>
    `
  },
  'cruise-deck': {
    sky: ['#041b33', '#1e40af', '#312e81'],
    glow: '#38bdf8',
    accent: '#f472b6',
    motif: `
      <circle cx="645" cy="78" r="30" fill="#e0f2fe" opacity="0.9"/>
      <path d="M0 245 Q200 226 400 245 T800 245 L800 420 L0 420 Z" fill="#06162d"/>
      <path d="M145 222 L655 222 L605 280 L195 280 Z" fill="#172554" stroke="#38bdf8" stroke-opacity="0.6" stroke-width="2"/>
    `
  },
  'cozy-homestay': {
    sky: ['#071e16', '#164e38', '#1e1b4b'],
    glow: '#34d399',
    accent: '#fbbf24',
    motif: `
      <circle cx="660" cy="76" r="26" fill="#d1fae5" opacity="0.82"/>
      <path d="M210 318 L210 192 L400 102 L590 192 L590 318 Z" fill="#0f1b20" stroke="#34d399" stroke-opacity="0.48" stroke-width="2.5"/>
      <rect x="265" y="218" width="96" height="66" rx="8" fill="#fbbf24" opacity="0.88"/>
      <rect x="439" y="218" width="96" height="66" rx="8" fill="#fbbf24" opacity="0.58"/>
    `
  }
};

function renderWorldSvg({ sky, glow, accent, motif }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${sky[0]}"/>
      <stop offset="55%" stop-color="${sky[1]}"/>
      <stop offset="100%" stop-color="${sky[2]}"/>
    </linearGradient>
    <radialGradient id="orb" cx="50%" cy="42%" r="58%">
      <stop offset="0%" stop-color="${glow}" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <filter id="blur24" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="24"/></filter>
    <filter id="blur12" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="12"/></filter>
    <filter id="blur8" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>
  </defs>
  <rect width="800" height="420" fill="url(#bg)"/>
  <rect width="800" height="420" fill="url(#orb)"/>
  <circle cx="115" cy="48" r="1.8" fill="#fff" opacity="0.6"/>
  <circle cx="290" cy="36" r="1.4" fill="#fff" opacity="0.45"/>
  <circle cx="535" cy="44" r="1.8" fill="${accent}" opacity="0.65"/>
  ${motif}
</svg>`;
}

const step1RoleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="s1bg" cx="50%" cy="48%" r="54%">
      <stop offset="0%" stop-color="#c026d3" stop-opacity="0.34"/>
      <stop offset="65%" stop-color="#31105c" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#0b091d" stop-opacity="1"/>
    </radialGradient>
    <linearGradient id="maskL" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f472b6"/>
      <stop offset="100%" stop-color="#9333ea"/>
    </linearGradient>
    <linearGradient id="maskR" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fde68a"/>
      <stop offset="100%" stop-color="#f59e0b"/>
    </linearGradient>
    <filter id="s1blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="20"/></filter>
  </defs>
  <rect width="512" height="512" fill="#0b091d"/>
  <rect width="512" height="512" fill="url(#s1bg)"/>
  <circle cx="256" cy="250" r="120" fill="#d946ef" opacity="0.22" filter="url(#s1blur)"/>
  <!-- Floating character role medallion back -->
  <g transform="translate(216 146) rotate(12)">
    <path d="M0 32 Q74 0 148 32 L140 128 Q132 192 74 214 Q16 192 8 128 Z" fill="#170f30" stroke="url(#maskR)" stroke-width="4" opacity="0.88"/>
    <ellipse cx="48" cy="96" rx="18" ry="10" fill="#fde68a" opacity="0.85"/>
    <ellipse cx="100" cy="96" rx="18" ry="10" fill="#fde68a" opacity="0.85"/>
  </g>
  <!-- Hero foreground role mask -->
  <g transform="translate(132 152) rotate(-8)">
    <path d="M0 36 Q82 0 164 36 L154 140 Q144 208 82 232 Q20 208 10 140 Z" fill="#140c29" stroke="url(#maskL)" stroke-width="5"/>
    <path d="M32 102 Q54 88 72 102 Q54 114 32 102 Z" fill="#f9a8d4"/>
    <path d="M92 102 Q114 88 132 102 Q114 114 92 102 Z" fill="#f9a8d4"/>
    <path d="M56 158 Q82 174 108 158" fill="none" stroke="#f472b6" stroke-width="4" stroke-linecap="round"/>
  </g>
  <circle cx="122" cy="148" r="4" fill="#fde047" opacity="0.85"/>
  <circle cx="388" cy="156" r="3.5" fill="#f472b6" opacity="0.9"/>
  <circle cx="370" cy="364" r="3" fill="#c084fc" opacity="0.75"/>
</svg>`;

const step2WatchSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="s2bg" cx="50%" cy="46%" r="54%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.32"/>
      <stop offset="62%" stop-color="#312e81" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#0b091d" stop-opacity="1"/>
    </radialGradient>
    <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#7dd3fc" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </linearGradient>
    <filter id="s2blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="18"/></filter>
  </defs>
  <rect width="512" height="512" fill="#0b091d"/>
  <rect width="512" height="512" fill="url(#s2bg)"/>
  <!-- Converging stage spotlight beams -->
  <polygon points="150,48 360,360 152,360" fill="url(#beam)" opacity="0.5"/>
  <polygon points="362,48 360,360 152,360" fill="url(#beam)" opacity="0.45"/>
  <!-- Theatre curtains left/right -->
  <path d="M52 70 Q132 180 90 365 L52 365 Z" fill="#1e1b4b" stroke="#818cf8" stroke-opacity="0.45" stroke-width="2"/>
  <path d="M460 70 Q380 180 422 365 L460 365 Z" fill="#1e1b4b" stroke="#818cf8" stroke-opacity="0.45" stroke-width="2"/>
  <!-- Illuminated theatre stage ellipse & cinema aperture eye -->
  <ellipse cx="256" cy="348" rx="135" ry="26" fill="#38bdf8" opacity="0.22" filter="url(#s2blur)"/>
  <ellipse cx="256" cy="348" rx="126" ry="22" fill="#131836" stroke="#38bdf8" stroke-opacity="0.55" stroke-width="2"/>
  <path d="M138 232 Q256 142 374 232 Q256 322 138 232 Z" fill="#111633" stroke="#60a5fa" stroke-width="4"/>
  <circle cx="256" cy="232" r="44" fill="#1d4ed8" stroke="#bae6fd" stroke-width="3"/>
  <polygon points="244,214 278,232 244,250" fill="#e0f2fe"/>
  <circle cx="182" cy="144" r="3" fill="#bae6fd" opacity="0.8"/>
  <circle cx="338" cy="148" r="3.5" fill="#818cf8" opacity="0.8"/>
</svg>`;

for (const [slug, cfg] of Object.entries(SCENES)) {
  fs.writeFileSync(path.join(worldsDir, `${slug}.svg`), renderWorldSvg(cfg), 'utf8');
}
fs.writeFileSync(path.join(stepsDir, 'step-1-role.svg'), step1RoleSvg, 'utf8');
fs.writeFileSync(path.join(stepsDir, 'step-2-watch.svg'), step2WatchSvg, 'utf8');
console.log(`Generated ${Object.keys(SCENES).length} SVG worlds + 2 step illustrations.`);
