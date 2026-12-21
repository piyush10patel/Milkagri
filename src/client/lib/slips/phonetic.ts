// Cross-script, sound-based name comparison. Slips are often written in
// Hindi (रामलाल) while the farmer list is in English (Ramlal), so names are
// compared on a romanised "sound key" instead of on their letters.
// Pure functions — no I/O.

const DEVANAGARI = /[\u0900-\u097F]/;

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  // Precomposed nukta letters.
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};

/** How a following nukta (़) changes a consonant's sound. */
const NUKTA: Record<string, string> = { k: 'q', kh: 'kh', g: 'g', j: 'z', d: 'r', dh: 'rh', ph: 'f' };

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऍ': 'e', 'ऑ': 'o',
};

const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o',
};

const VIRAMA = '्';
const NUKTA_SIGN = '़';
const NASALS = new Set(['ं', 'ँ']);
const VISARGA = 'ः';

interface Unit {
  consonant: string;
  /** Latin vowel sound; null when the consonant is vowel-less (virama / dropped schwa). */
  vowel: string | null;
  /** True while the vowel is the consonant's implicit "a" (no matra written). */
  inherent: boolean;
  tail: string;
}

export function containsDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}

function unitsToLatin(units: Unit[]): string {
  // Hindi drops the implicit "a" at the end of a word (राम = "ram", not
  // "rama") unless the word ends in a consonant cluster (कृष्ण = "krishna").
  const last = units[units.length - 1];
  if (units.length > 1 && last.inherent && last.tail === '' && units[units.length - 2].vowel !== null) {
    last.vowel = null;
  }
  // ...and between two pronounced syllables (रामलाल = "ramlal", not
  // "ramalal"). Scanning right to left never drops two in a row.
  for (let i = units.length - 2; i >= 1; i--) {
    const unit = units[i];
    const prev = units[i - 1];
    const next = units[i + 1];
    if (unit.inherent && unit.tail === '' && prev.vowel !== null && next.consonant !== '' && next.vowel !== null) {
      unit.vowel = null;
    }
  }
  return units.map((u) => u.consonant + (u.vowel ?? '') + u.tail).join('');
}

function wordToLatin(word: string): string {
  const units: Unit[] = [];
  let out = '';
  const flush = () => {
    if (units.length > 0) out += unitsToLatin(units.splice(0));
  };

  for (const ch of word) {
    const last = units[units.length - 1];
    if (CONSONANTS[ch] !== undefined) {
      units.push({ consonant: CONSONANTS[ch], vowel: 'a', inherent: true, tail: '' });
    } else if (ch === NUKTA_SIGN) {
      if (last) last.consonant = NUKTA[last.consonant] ?? last.consonant;
    } else if (MATRAS[ch] !== undefined) {
      if (last) {
        last.vowel = MATRAS[ch];
        last.inherent = false;
      }
    } else if (ch === VIRAMA) {
      if (last) {
        last.vowel = null;
        last.inherent = false;
      }
    } else if (VOWELS[ch] !== undefined) {
      units.push({ consonant: '', vowel: VOWELS[ch], inherent: false, tail: '' });
    } else if (NASALS.has(ch)) {
      if (last) last.tail += 'n';
    } else if (ch === VISARGA) {
      if (last) last.tail += 'h';
    } else {
      flush();
      out += ch;
    }
  }
  flush();
  return out;
}

/** "रामलाल" → "raamlaal". Text that is not Devanagari passes through unchanged. */
export function devanagariToLatin(text: string): string {
  return text
    .normalize('NFC')
    .split(/(\s+)/)
    .map((part) => (containsDevanagari(part) ? wordToLatin(part) : part))
    .join('');
}

/**
 * Reduces one word to how it sounds, so the usual spelling variants of an
 * Indian name collapse together: Raamlaal / Ramlal, Suneeta / Sunita,
 * Wijay / Vijay, Shyam / Syam, Bhola / Bola, Gourav / Gaurav.
 */
function soundOfWord(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/ck/g, 'k')
    .replace(/c(?!h)/g, 'k')
    .replace(/ee|ii|ie/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/ou/g, 'au')
    .replace(/aa/g, 'a')
    .replace(/sh/g, 's')
    // Drop aspiration: kh/gh/ch/jh/th/dh/ph/bh are often written without the h.
    .replace(/([kgcjtdpb])h/g, '$1')
    .replace(/n(?=[bpm])/g, 'm')
    .replace(/(.)\1+/g, '$1');
}

export interface SoundKey {
  /** Whole name with spaces removed: "Ram Lal" and "Ramlal" agree. */
  joined: string;
  words: string[];
}

const keyCache = new Map<string, SoundKey>();
const KEY_CACHE_LIMIT = 5000;

export function soundKey(name: string): SoundKey {
  const cached = keyCache.get(name);
  if (cached) return cached;
  const words = devanagariToLatin(name)
    .split(/\s+/)
    .map(soundOfWord)
    .filter(Boolean);
  const key = { joined: words.join(''), words };
  if (keyCache.size >= KEY_CACHE_LIMIT) keyCache.clear();
  keyCache.set(name, key);
  return key;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  return maxLen === 0 ? 0 : 1 - editDistance(a, b) / maxLen;
}

const WORD_MATCH = 0.8;

/**
 * How alike two names sound, 0–1, regardless of script or spelling.
 * Takes the better of whole-name similarity and word overlap, so a slip
 * that says only "रामलाल" still matches "Ramlal Yadav".
 */
export function soundSimilarity(a: string, b: string): number {
  const ka = soundKey(a);
  const kb = soundKey(b);
  if (!ka.joined || !kb.joined) return 0;

  const whole = similarity(ka.joined, kb.joined);

  const unused = [...kb.words];
  let matched = 0;
  for (const word of ka.words) {
    let bestIndex = -1;
    let bestScore = WORD_MATCH;
    unused.forEach((candidate, index) => {
      const score = similarity(word, candidate);
      if (score >= bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    if (bestIndex >= 0) {
      matched += 1;
      unused.splice(bestIndex, 1);
    }
  }
  const words = (2 * matched) / (ka.words.length + kb.words.length);

  return Math.max(whole, words);
}
