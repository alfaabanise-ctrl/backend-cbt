#!/usr/bin/env node
/**
 * Scrape objective past questions from myschool.ng and save them as JSON
 * in the shape of your Mongoose `Question` model.
 *
 * Setup (Node 18+):
 *   npm install cheerio
 *
 * Run:
 *   node scrape-myschool.mjs
 *   node scrape-myschool.mjs --subject english-language --exam jamb --year 2026
 *   node scrape-myschool.mjs --end 1 --out test.json        (quick test, page 1 only)
 *
 * Options:
 *   --subject  english-language   slug used in the myschool URL (also saved as subject)
 *   --exam     jamb
 *   --year     2026
 *   --qtype    obj
 *   --source   MYSCHOOL
 *   --start    1
 *   --end      60                 safety limit, stops earlier when pages run out
 *   --delay    1000               milliseconds between requests
 *   --out      <file>.json        default: myschool-<subject>-<exam>-<year>.json
 *
 * Safe to stop and re-run: pages are cached in ./myschool_cache and
 * questions already in the output file are not added twice.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as cheerio from "cheerio";

const BASE = "https://myschool.ng";
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};
const LETTERS = "abcde";
const STOP_WORDS = ["download offline app", "report an error", "add to bookmark"];
const LOCKED_WORDS = ["get myschool", "detailed ai explanation"];
const END_OF_EXPLANATION = ["video explanation", "go back", "prev question", "next question"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => s.replace(/[ \t]+/g, " ").replace(/\u00a0/g, " ").trim();
const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (s) => escapeHtml(s).replace(/\n/g, "<br>");
const norm = (s) => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------
async function fetchText(url, tries = 4) {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      if (res.ok) return await res.text();
      if (res.status === 404) return null;
      if ([403, 429, 503].includes(res.status)) {
        const wait = 8000 * (attempt + 1);
        console.log(`   server said ${res.status}, waiting ${wait / 1000}s...`);
        await sleep(wait);
        continue;
      }
    } catch (e) {
      console.log(`   network error (${e.name}), retrying...`);
      await sleep(3000 * (attempt + 1));
    }
  }
  return null;
}

/** Returns [{ id, number }] for one list page, in order. */
async function listPage(args, page) {
  const qs = new URLSearchParams({
    exam_type: args.exam,
    exam_year: String(args.year),
    type: args.qtype,
    page: String(page),
  });
  const html = await fetchText(`${BASE}/classroom/${args.subject}?${qs}`);
  if (!html) return [];

  const slug = args.subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "Question 16 ... /classroom/<subject>/78100"
  const withNumber = new RegExp(`Question\\s*(\\d+)[\\s\\S]*?/classroom/${slug}/(\\d+)`, "g");
  const items = [];
  const seen = new Set();
  for (const m of html.matchAll(withNumber)) {
    if (!seen.has(m[2])) {
      seen.add(m[2]);
      items.push({ id: m[2], number: Number(m[1]) });
    }
  }
  // fallback: ids without numbers
  const onlyIds = new RegExp(`/classroom/${slug}/(\\d+)`, "g");
  for (const m of html.matchAll(onlyIds)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      items.push({ id: m[1], number: null });
    }
  }
  return items;
}

async function detailPage(args, id, cacheDir) {
  const file = path.join(cacheDir, `${id}.html`);
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  const qs = new URLSearchParams({
    exam_type: args.exam,
    exam_year: String(args.year),
    type: args.qtype,
  });
  const html = await fetchText(`${BASE}/classroom/${args.subject}/${id}?${qs}`);
  if (html) {
    fs.writeFileSync(file, html, "utf8");
    await sleep(args.delay);
  }
  return html;
}

// ---------------------------------------------------------------------------
// Parsing one question page
// ---------------------------------------------------------------------------
/** All text nodes that come after the <h1>, in document order. */
function textAfterH1($, h1) {
  const tokens = [];
  let passed = false;
  const walk = (node) => {
    if (node === h1) {
      passed = true; // everything inside the h1 itself is skipped
      return;
    }
    if (node.type === "text") {
      if (!passed) return;
      const parent = node.parent;
      if (parent && ["script", "style", "noscript"].includes(parent.name)) return;
      const t = clean(node.data || "");
      if (t) tokens.push(t);
      return;
    }
    if (node.type === "script" || node.type === "style") return;
    for (const child of node.children || []) walk(child);
  };
  walk($.root()[0]);
  return tokens;
}

export function parseQuestion(html) {
  const $ = cheerio.load(html);
  const h1El = $("h1").first();
  if (!h1El.length) return { error: "no <h1> (question title) found" };

  // ---- question text + html ----
  const questionHtml = (h1El.html() || "").trim();
  const copy = h1El.clone();
  copy.find("br").replaceWith("\n");
  const firstBold = copy.find("b, strong").first();
  if (firstBold.length) {
    const next = firstBold[0].next;
    if (!(next && next.type === "text" && next.data.startsWith("\n"))) firstBold.after("\n");
  }
  const question = copy
    .text()
    .split("\n")
    .map(clean)
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();

  let imageUrl = null;
  const img = h1El.find("img").first();
  if (img.length && img.attr("src")) imageUrl = new URL(img.attr("src"), BASE).href;

  // ---- options: tokens "a" <text> "b" <text> ... ----
  const tokens = textAfterH1($, h1El[0]);
  const opts = {};
  const order = [];
  let current = null;
  const beforeOptions = [];
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (STOP_WORDS.some((w) => low.startsWith(w))) break;
    const want = order.length < LETTERS.length ? LETTERS[order.length] : null;
    const hasText = current !== null && opts[current].length > 0;
    if (want && low === want && (current === null || hasText)) {
      current = want;
      opts[current] = [];
      order.push(want);
    } else if (current !== null) {
      opts[current].push(t);
    } else {
      beforeOptions.push(t);
    }
  }
  const options = { a: null, b: null, c: null, d: null, e: null };
  const optionsHtml = {};
  for (const k of order) {
    const v = opts[k].join(" ").trim();
    if (v) {
      options[k] = v;
      optionsHtml[k] = toHtml(v);
    }
  }
  if (Object.values(options).filter(Boolean).length < 2) return { error: "could not find the options" };

  // ---- correct answer + explanation ----
  let answer = null;
  let explanation = "";
  const lowered = tokens.map((t) => t.toLowerCase());
  const k = lowered.indexOf("correct option");
  if (k !== -1 && LETTERS.includes(lowered[k + 1] || "?") && (lowered[k + 1] || "").length === 1) {
    answer = lowered[k + 1];
    const parts = [];
    for (const t of tokens.slice(k + 2)) {
      const low = t.toLowerCase();
      if (END_OF_EXPLANATION.some((w) => low.startsWith(w))) break;
      if (LOCKED_WORDS.some((w) => low.includes(w))) continue;
      parts.push(t);
    }
    explanation = parts.join("\n").trim();
  }
  if (!answer || !options[answer]) return { error: "no correct answer shown on the page" };

  return {
    question,
    questionHtml,
    options,
    optionsHtml,
    answer,
    explanation,
    imageUrl,
    passage: beforeOptions.join("\n").trim(),
  };
}

// ---------------------------------------------------------------------------
// Build a document in the shape of the Mongoose Question model
// ---------------------------------------------------------------------------
export function toQuestionDoc(parsed, ctx) {
  const { args, id, number, page } = ctx;
  return {
    source: args.source,
    sourceId: id,

    section: null,
    question: parsed.question,
    questionText: parsed.question,
    text: parsed.question,

    subject: args.subject,
    examType: args.exam,
    year: args.year,
    questionNumber: number,
    number,

    options: parsed.options, // { a, b, c, d, e }

    answer: parsed.answer,
    correctAnswer: parsed.answer,

    explanation: parsed.explanation
      ? {
          questionId: id,
          explanation: parsed.explanation,
          simplifiedExplanation: null,
          commonMistakes: [],
          solutionImageUrl: null,
          sourceType: "myschool",
          confidence: null,
          needsReview: false,
        }
      : null,

    topic: null,
    difficulty: null,
    classification: null,

    image: parsed.imageUrl,
    imageUrl: parsed.imageUrl,

    country: "NG",

    // the HTML version is kept here so no formatting is lost
    metadata: {
      questionHtml: parsed.questionHtml,
      optionsHtml: parsed.optionsHtml,
      passage: parsed.passage || null,
      page,
    },
    rawData: {
      url: `${BASE}/classroom/${args.subject}/${id}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function readArgs(argv) {
  const args = {
    subject: "english-language",
    exam: "jamb",
    year: 2027,
    qtype: "obj",
    source: "MYSCHOOL",
    start: 1,
    end: 60,
    delay: 1000,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const val = argv[++i];
    if (!(key in args)) throw new Error(`Unknown option --${key}`);
    args[key] = typeof args[key] === "number" ? Number(val) : val;
  }
  args.out ||= `myschool-${args.subject}-${args.exam}-${args.year}.json`;
  return args;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const cacheDir = "myschool_cache";
  fs.mkdirSync(cacheDir, { recursive: true });

  // continue from an earlier run
  let docs = [];
  if (fs.existsSync(args.out)) {
    docs = JSON.parse(fs.readFileSync(args.out, "utf8"));
    console.log(`Loaded ${docs.length} questions from ${args.out}`);
  }
  const haveIds = new Set(docs.map((d) => d.sourceId));
  const haveText = new Set(docs.map((d) => norm(d.question)));

  const problems = [];
  let added = 0;
  let dup = 0;
  let emptyPages = 0;

  for (let page = args.start; page <= args.end; page++) {
    const items = await listPage(args, page);
    await sleep(args.delay);
    if (!items.length) {
      console.log(`Page ${page}: no questions found`);
      if (++emptyPages >= 2) break;
      continue;
    }
    emptyPages = 0;
    console.log(`Page ${page}: ${items.length} questions`);

    for (const { id, number } of items) {
      if (haveIds.has(id)) {
        dup++;
        continue;
      }
      const html = await detailPage(args, id, cacheDir);
      if (!html) {
        problems.push({ page, id, why: "page could not be downloaded" });
        continue;
      }
      const parsed = parseQuestion(html);
      if (parsed.error) {
        problems.push({ page, id, why: parsed.error });
        continue;
      }
      if (haveText.has(norm(parsed.question))) {
        dup++;
        continue;
      }
      docs.push(toQuestionDoc(parsed, { args, id, number, page }));
      haveIds.add(id);
      haveText.add(norm(parsed.question));
      added++;
    }
    // save after every page so nothing is lost if you stop
    fs.writeFileSync(args.out, JSON.stringify(docs, null, 2), "utf8");
  }

  fs.writeFileSync(args.out, JSON.stringify(docs, null, 2), "utf8");
  console.log(`\nDone. Added ${added}, skipped ${dup} duplicates, ${problems.length} problems.`);
  console.log(`Saved ${docs.length} questions to ${args.out}`);
  if (problems.length) {
    fs.writeFileSync("myschool_problems.json", JSON.stringify(problems, null, 2), "utf8");
    console.log("Problem list saved to myschool_problems.json");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}