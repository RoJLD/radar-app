// A link as a QR code in the terminal, for the phone's camera: byte mode, the lowest correction level, versions 1 to 9
// (230 bytes). Written here because this folder runs with Node alone; the tests compare it with a published encoder.

const EC = [7, 10, 15, 20, 26, 18, 20, 24, 30];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2];
const WORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

/** A product in the code's field, GF(256) by 0x11d. */
function times(a: number, b: number): number {
  let out = 0;
  for (let i = 7; i >= 0; i--) out = (out << 1) ^ ((out >> 7) * 0x11d) ^ (((b >> i) & 1) * a);
  return out;
}

/** The correction words of one block (Reed-Solomon). */
function correction(data: readonly number[], degree: number): number[] {
  let divisor = [1];
  for (let i = 0, root = 1; i < degree; i++, root = times(root, 2)) {
    const next = [...divisor, 0];
    divisor.forEach((d, j) => (next[j + 1]! ^= times(d, root)));
    divisor = next;
  }
  const rest = [...data, ...new Array<number>(degree).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i]!;
    divisor.forEach((d, j) => (rest[i + j]! ^= times(d, lead)));
  }
  return rest.slice(data.length);
}

/** `value` followed by its remainder, for the format and the version written beside the corners. */
function checked(value: number, by: number, bits: number): number {
  let rest = value;
  for (let i = 0; i < bits; i++) rest = (rest << 1) ^ ((rest >> (bits - 1)) * by);
  return (value << bits) | rest;
}

/** The code's squares, true for dark, without its margin; null when the text is too long. */
export function qrOf(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  const v = WORDS.findIndex((words, i) => bytes.length + 2 <= words - EC[i]! * BLOCKS[i]!);
  if (v < 0) return null;
  const [degree, blocks] = [EC[v]!, BLOCKS[v]!];
  const room = WORDS[v]! - degree * blocks;

  // The mode (0100), the length on 8 bits, the bytes, an end (0000): all is shifted by half a byte.
  const data: number[] = [];
  const shifted = [bytes.length, ...bytes];
  for (let i = 0, half = 4; i <= shifted.length; i++) {
    const b = shifted[i] ?? 0;
    data.push((half << 4) | (b >> 4));
    half = b & 15;
  }
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  // Versions 1 to 9 at this level cut the data in equal blocks.
  const size = room / blocks;
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const ends = parts.map((p) => correction(p, degree));
  const words = [parts, ends].flatMap((set) => set[0]!.flatMap((_, i) => set.map((p) => p[i]!)));

  const n = 21 + 4 * v;
  const dark = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const taken = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const put = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    dark[y]![x] = on;
    taken[y]![x] = true;
  };
  const square = (cx: number, cy: number, reach: number, light: readonly number[]) => {
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) put(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))));
  };
  for (let i = 0; i < n; i++) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  for (const [x, y] of [[3, 3], [n - 4, 3], [3, n - 4]] as const) square(x, y, 4, [2, 4]);
  for (const y of ALIGN[v]!) for (const x of ALIGN[v]!) if (!(x === 6 && y === 6) && !(x === 6 && y === n - 7) && !(x === n - 7 && y === 6)) square(x, y, 2, [1]);

  // The level (low, 01) and the mask (0), twice; then the version, from 7 on.
  const format = checked(0b01000, 0x537, 10) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const on = ((format >> i) & 1) === 1;
    if (i < 8) put(n - 1 - i, 8, on);
    else put(8, n - 15 + i, on);
    if (i < 6) put(8, i, on);
    else if (i < 8) put(8, i + 1, on);
    else put(i === 8 ? 7 : 14 - i, 8, on);
  }
  put(8, n - 8, true);
  if (v >= 6) {
    const version = checked(v + 1, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const [a, b, on] = [n - 11 + (i % 3), Math.floor(i / 3), ((version >> i) & 1) === 1];
      put(a, b, on);
      put(b, a, on);
    }
  }

  // The words, two columns at a time from the right, up then down; the mask turns every other square over.
  let at = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const y = up ? n - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (taken[y]![x]) continue;
        const bit = (((words[at >> 3] ?? 0) >> (7 - (at & 7))) & 1) === 1;
        at++;
        dark[y]![x] = bit !== ((x + y) % 2 === 0);
      }
    }
  }
  return dark;
}

/** The same as lines of text, dark on light whatever the terminal's colours; none when the text is too long. */
export function qrLines(text: string): string[] {
  const code = qrOf(text);
  if (!code) return [];
  const margin = 2;
  const at = (x: number, y: number) => code[y - margin]?.[x - margin] === true;
  const lines: string[] = [];
  for (let y = 0; y < code.length + 2 * margin; y += 2) {
    let line = "";
    for (let x = 0; x < code.length + 2 * margin; x++) line += at(x, y) ? (at(x, y + 1) ? "█" : "▀") : at(x, y + 1) ? "▄" : " ";
    lines.push(`\u001b[30;107m${line}\u001b[0m`);
  }
  return lines;
}
