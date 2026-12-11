import { useId } from 'react';

/** Original botanical linework, shared by the course cover and chapter pages. */
export function NutritionArt({ className = '' }: { className?: string }) {
  const id = useId().replaceAll(':', '');
  const leaves = [
    [310, 238, -143, .85], [316, 206, -32, .86], [305, 170, -145, .87],
    [306, 130, -46, .8], [282, 100, -116, .84], [278, 68, -77, .72],
    [360, 270, -41, .75], [354, 230, -130, .8], [365, 192, -37, .9],
    [354, 151, -110, .86], [360, 108, -57, .84],
    [229, 240, -161, .85], [223, 206, -107, .76], [182, 206, -151, .72],
  ];
  const beans = Array.from({ length: 32 }, (_, i) => ({
    x: 247 + (i % 7) * 18 + Math.sin(i * 2.8) * 6,
    y: 322 + Math.floor(i / 7) * 15 + Math.cos(i * 1.7) * 4,
    r: 6 + (i % 3) * .7,
  }));
  return <svg className={`nutrition-art ${className}`} viewBox="0 0 440 430" fill="none" aria-hidden="true">
    <defs>
      <pattern id={`${id}-hatch`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><path d="M0 0V4" stroke="#79836a" strokeWidth=".55" opacity=".45"/></pattern>
      <pattern id={`${id}-dots`} width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r=".6" fill="#7d836c"/><circle cx="7" cy="7" r=".4" fill="#7d836c"/></pattern>
      <radialGradient id={`${id}-egg`} cx=".3" cy=".3" r=".8"><stop stopColor="#fffdf5"/><stop offset=".62" stopColor="#f3f1e6"/><stop offset="1" stopColor="#d6d7c5"/></radialGradient>
      <linearGradient id={`${id}-leaf`} x2="1" y2="1"><stop stopColor="#e8e9da"/><stop offset="1" stopColor="#c5cdb8"/></linearGradient>
      <g id={`${id}-leaf-shape`}>
        <path d="M0 0C12-23 43-25 74-7C52-5 41 20 15 9Z" fill={`url(#${id}-leaf)`} stroke="#758068" strokeWidth=".8"/>
        <path d="M0 0Q39-8 74-7" stroke="#69745f" strokeWidth=".9"/>
        {Array.from({ length: 10 }, (_, i) => { const x = 9 + i * 5.2; return <g key={i} stroke="#7f8971" strokeWidth=".45"><path d={`M${x} ${-i * .45}q5-8 12 ${-12 + i * .7}`}/><path d={`M${x} ${-i * .45}q8 6 15 ${10 - i * .8}`}/></g>; })}
        <path d="M4 0C19-17 43-21 68-8C48-4 39 14 17 7Z" fill={`url(#${id}-hatch)`} opacity=".7"/>
      </g>
      <g id={`${id}-seed`}><ellipse rx="8" ry="5.5" fill="#e5e1cc" stroke="#85836a" strokeWidth=".7"/><path d="M-5 1Q-1-4 5-2M-4 2Q0-2 4-1" stroke="#a2a087" strokeWidth=".5"/></g>
    </defs>
    <ellipse cx="235" cy="388" rx="160" ry="12" fill={`url(#${id}-dots)`} opacity=".45"/>
    <g stroke="#7c876f" strokeWidth="1.2" strokeLinecap="round">
      <path d="M285 332C329 242 320 157 278 49M295 333C365 284 384 199 360 97M277 317C262 265 219 234 177 207"/>
      <path d="M288 330C329 243 324 161 281 60" strokeWidth=".45"/>
    </g>
    {leaves.map(([x, y, angle, scale], i) => <use key={i} href={`#${id}-leaf-shape`} transform={`translate(${x} ${y}) rotate(${angle}) scale(${scale})`}/>)}
    <g transform="translate(35 232) rotate(-8 90 25)" stroke="#7b826c" strokeWidth=".85">
      <path d="M8 34C39-6 103-9 143 20L175 3L167 31L180 51L142 40C97 66 34 63 8 34Z" fill="#e0e3d3"/>
      <path d="M8 34C38 10 100 1 143 20M12 37C57 54 112 49 142 40M143 20Q151 30 142 40"/>
      <path d="M59 4L84-13L107 4M63 57L88 69L102 54" fill={`url(#${id}-hatch)`}/>
      <path d="M43 10Q61 33 43 53M45 11Q66 31 46 52"/>
      <circle cx="27" cy="28" r="5" fill="#f4f3e9"/><circle cx="27" cy="28" r="2" fill="#68755f"/>
      <path d="M9 35L22 39M167 13L150 29L173 44M162 19L152 31L169 39"/>
      {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${59 + i * 9} ${13 + Math.abs(i - 4) * 1.4}q-9 11 0 22`} strokeWidth=".5"/>)}
      <path d="M56 11Q105 4 138 23L137 39Q93 58 56 48Z" fill={`url(#${id}-hatch)`}/>
      <path d="M57 34Q83 26 101 36L84 44Z" fill="#d2d8c3"/>
    </g>
    <g stroke="#93947b" strokeWidth=".8">
      <path d="M223 236L294 222L335 241L265 257Z" fill="#fbf9ef"/>
      <path d="M223 236L265 257L264 320L221 294Z" fill="#edecdf"/>
      <path d="M265 257L335 241L333 300L264 320Z" fill="#dedfcd"/>
      <path d="M223 236L294 222L335 241L265 257Z" fill={`url(#${id}-dots)`} opacity=".65"/>
      <path d="M265 257L335 241L333 300L264 320Z" fill={`url(#${id}-hatch)`}/>
      {Array.from({ length: 17 }, (_, i) => <ellipse key={i} cx={274 + ((i * 17) % 53)} cy={267 + ((i * 13) % 31)} rx={1 + (i % 2)} ry="1.3" fill="#abb29a" stroke="none" opacity=".6"/>)}
    </g>
    <g stroke="#8e947a" strokeWidth=".65">
      <ellipse cx="173" cy="307" rx="32" ry="41" transform="rotate(-32 173 307)" fill={`url(#${id}-egg)`}/>
      <ellipse cx="224" cy="314" rx="34" ry="44" transform="rotate(23 224 314)" fill={`url(#${id}-egg)`}/>
      <ellipse cx="207" cy="363" rx="35" ry="45" transform="rotate(-43 207 363)" fill={`url(#${id}-egg)`}/>
      <path d="M154 284Q140 310 164 332M243 295Q260 321 235 346M181 345Q172 365 199 389" stroke="#abb098" strokeWidth=".5"/>
      <path d="M154 284Q140 310 164 332M243 295Q260 321 235 346M181 345Q172 365 199 389" stroke={`url(#${id}-hatch)`} strokeWidth="7"/>
    </g>
    <g stroke="#92967b" strokeWidth=".7">
      {beans.map((bean, i) => <g key={i}><circle cx={bean.x} cy={bean.y} r={bean.r} fill={i % 3 ? '#e2e5d1' : '#f0efdf'}/><path d={`M${bean.x - 2} ${bean.y + 3}q5 1 5-5`} strokeWidth=".5"/><circle cx={bean.x - 2} cy={bean.y - 2} r="1.4" fill="#f7f7ec" stroke="none"/></g>)}
    </g>
    <g transform="translate(304 305)" stroke="#7c836d" strokeWidth=".8"><path d="M14 4C-2-7-13-3-13 9C-16 25 3 28 14 18C20 6 35-3 43 5C56 22 25 40 12 32C0 28-2 18 14 4Z" fill="#cdd5ba"/><path d="M-9 8Q7-3 12 12M23 16Q36 2 43 10M21 27Q39 27 42 16"/><path d="M-11 9Q-7 26 13 18M18 29Q32 36 45 19" strokeWidth="2" stroke={`url(#${id}-hatch)`}/></g>
    {[ [106, 341, -25], [126, 356, 20], [99, 372, 0], [139, 388, -23], [164, 398, 13], [271, 402, 20], [294, 395, -20] ].map(([x, y, angle], i) => <use key={i} href={`#${id}-seed`} transform={`translate(${x} ${y}) rotate(${angle})`}/>)}
    <path d="M104 401Q227 420 356 399M119 407Q238 422 323 407" stroke="#aaa78d" strokeWidth=".5" strokeDasharray="2 5"/>
  </svg>;
}

export function BrandMark() {
  return <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M31 44C25 30 33 16 53 7C54 25 47 37 31 44Z" fill="#aa9964"/>
    <path d="M28 41C15 37 11 27 15 14C27 21 31 30 28 41Z" fill="#b5a574"/>
    <path d="M31 47Q35 25 49 13M28 45Q24 30 17 20" stroke="#877b50" strokeWidth="1.1"/>
    <path d="M6 47Q21 44 31 53Q43 46 58 48M6 54Q20 51 31 59Q44 52 58 54M10 42Q23 42 29 49" stroke="#a99458" strokeWidth="2" strokeLinecap="round"/>
  </svg>;
}
