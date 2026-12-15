// Turns a story's ambient label (for example "Studio Buzz & Rain on Canvas")
// into the layers of background sound that fit it. Pure data and regex only, so
// the tests can run it in Node. Any new label works without extra setup: the
// words it contains pick the layers, and an unknown label falls back to a soft
// atmospheric bed.

const RULES = [
  { layer: 'rain', pattern: /rain|drizzle|monsoon|downpour|barsaat|baarish|storm/i },
  { layer: 'train', pattern: /train|track|rail|coupe|platform/i },
  { layer: 'radio', pattern: /radio|lo-?fi|broadcast/i },
  { layer: 'city', pattern: /city|skyline|traffic|street|town/i },
  { layer: 'buzz', pattern: /buzz|studio|electric|generator/i },
  { layer: 'hum', pattern: /\bac\b|air ?con|tube ?light|floodlight|\bhum\b|work ?lamp|desk ?lamp|light/i, unless: /fairy|oil ?lamp/i },
  { layer: 'wind', pattern: /wind|draught|draft|breeze|gust/i },
  { layer: 'crickets', pattern: /cricket|lawn|garden|forest|insect|meadow/i },
  { layer: 'waves', pattern: /ocean|wave|sea\b|surf|beach|tide/i },
  { layer: 'page', pattern: /page|book|paper/i },
  { layer: 'rustle', pattern: /leaf|rustle/i },
  { layer: 'bells', pattern: /\bbell|temple|ghanta/i },
  { layer: 'groans', pattern: /hull|groan|metal/i },
  { layer: 'creak', pattern: /door|creak|hinge|gate/i },
  { layer: 'alarm', pattern: /alarm|beep|siren|pulse/i },
  { layer: 'reed', pattern: /shehnai|flute|sitar|raga/i },
  { layer: 'fire', pattern: /oil ?lamp|lantern|diya|candle|fire|campfire/i },
  { layer: 'steam', pattern: /coffee|machine|steam|kettle|chai/i },
  { layer: 'guitar', pattern: /guitar|music|piano|melody|song|chord/i },
  { layer: 'chime', pattern: /announce|chime|fairy|sparkle|flicker/i },
  { layer: 'crowd', pattern: /crowd|murmur|chatter|bazaar/i },
  { layer: 'river', pattern: /river|stream|waterfall|current|water/i },
  { layer: 'birds', pattern: /bird|chirp|sparrow|pigeon/i },
  { layer: 'clatter', pattern: /clatter|cutlery|dishes|utensil|\bmess\b/i },
  { layer: 'drum', pattern: /dhol|drum|tabla|beat/i }
];

export const FALLBACK_LAYERS = ['pad'];

// Ordered list of layer names for a label, with no repeats.
export function layersForLabel(label) {
  const text = String(label || '');
  const layers = [];
  for (const rule of RULES) {
    if (layers.includes(rule.layer)) continue;
    if (rule.unless && rule.unless.test(text)) continue;
    if (rule.pattern.test(text)) layers.push(rule.layer);
  }
  return layers.length ? layers : [...FALLBACK_LAYERS];
}
