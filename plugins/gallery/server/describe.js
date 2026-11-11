/**
 * Galerie — the headless model call that writes a photo's description
 * (Kacey 1 gallery.js describe()).
 *
 * One call, no tools, the picture plus "Jen JSON." -> { title, caption, tags,
 * keywords }. It runs through the skeleton's LLM service:
 * ctx.llm.run({ prompt, system, images, effort: 'low', maxTurns: 1 }) — the
 * same model (config MODEL), no settings, no tools, no MCP, every built-in
 * disallowed, exactly what Kacey 1's own SDK call asked for. `images` is the
 * v2.0 addition of core/llm.js made for this plugin.
 */

export const MODEL_MAX_BYTES = 5 * 1024 * 1024;       // what the model accepts per image

export const DESCRIBE_SYSTEM = [
  'Popisuješ fotku do pánovy osobní galerie, aby ji později našel hledáním. Odpověz POUZE jedním JSON objektem, nic jiného:',
  '{"title": "…", "caption": "…", "tags": ["…"], "keywords": ["…"]}',
  'title: 2–6 slov česky, bez tečky na konci („Pes na zahradě u chalupy“).',
  'caption: 1–2 věty česky, konkrétně co je na fotce — co/kdo, kde, denní doba, nálada. Neodhaduj, kdo jsou lidé.',
  'tags: 3–8 krátkých štítků malými písmeny: hlavní předměty, místo, událost, druh snímku (účtenka, dokument, screenshot, jídlo, krajina).',
  'keywords: 10–25 dalších slov pro hledání: nadřazené pojmy (pes → zvíře, mazlíček), synonyma, barvy, roční období, venku/uvnitř, text čitelný na fotce.',
].join('\n');

export const DESCRIBE_PROMPT = 'Popiš tuto fotku podle pokynů. Jen JSON.';

/** The JSON object in a model answer, parsed. Throws 'model nevrátil JSON'. */
export function parseDescription(text) {
  const m = /\{[\s\S]*\}/.exec(String(text || ''));
  if (!m) throw new Error('model nevrátil JSON');
  return JSON.parse(m[0]);
}

function tooBig(img) {
  return Math.floor(String(img.data).length * 3 / 4) > MODEL_MAX_BYTES;
}

/**
 * The describer for a plugin ctx: (img) -> Promise<{ title, caption, tags, keywords }>.
 * Throws a Czech reason when it cannot run (no llm capability or service,
 * a candidate's dry-run) — the photo then ends `failed` with a retry.
 */
export function makeDescriber(ctx) {
  return async function describe(img, { timeoutMs = 90000 } = {}) {
    if (tooBig(img)) throw new Error('fotka je na popis moc velká');
    let llm;
    try { llm = ctx.llm; } catch { llm = null; }
    if (!llm || typeof llm.run !== 'function') throw new Error('model teď není k dispozici');
    /* A self-build candidate never spends a model call (its side effects are
       dry-run). The whole-app PREVIEW process of the core lane did describe
       in Kacey 1, so it still does: only candidates are stopped here. */
    if (ctx.candidate) throw new Error('náhled pluginu: popis modelem je vypnutý');
    const r = await llm.run({
      prompt: DESCRIBE_PROMPT, system: DESCRIBE_SYSTEM, images: [{ media_type: img.media_type, data: img.data }],
      effort: 'low', maxTurns: 1, timeoutMs, mcp: 'none',
    });
    return parseDescription(r && r.text);
  };
}
