export const MAX_PREFIX = 20;

/** Same normalization as the server: one space between words, upper case. */
export const normalizePrefix = (value: string) => value.trim().split(/\s+/).join(" ").toUpperCase();

/** Why a prefix cannot be used, or null. `used` maps each taken prefix to its category. */
export function prefixProblem(value: string, used: Map<string, string>): string | null {
  const prefix = normalizePrefix(value);
  if (!prefix) return null;
  if (/\d$/.test(prefix)) return "No puede terminar en número: el número se agrega solo.";
  const owner = used.get(prefix);
  return owner ? `Ya lo usa ${owner}.` : null;
}

/** A short prefix from the category's name that no other category uses: "Hormonas" → "HOR". */
export function suggestPrefix(nombre: string, used: Map<string, string>): string {
  const words = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const [first = "", second = ""] = words.filter(word => word.length > 2).concat(words);
  if (first.length < 2) return "";
  const options = [first.slice(0, 3)];
  if (second && second !== first) options.push(first.slice(0, 2) + second[0], first.slice(0, 3) + second[0]);
  for (let length = 4; length <= Math.min(first.length, 8); length++) options.push(first.slice(0, length));
  return options.find(option => !used.has(option)) ?? "";
}
