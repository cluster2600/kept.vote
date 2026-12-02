"use client";

import { useEffect, useRef, useState } from "react";
import {
  getTranslatorApi,
  progressFraction,
  splitQuoted,
  type BrowserTranslator,
  type TranslatorLanguages,
  type TranslatorStatic,
} from "@/lib/browser-translator";
import { fmt } from "@/lib/i18n/format";

/** UI strings, already formatted with the source language's name on the
 *  server. `progress` keeps a `{percent}` placeholder. */
export interface BrowserTranslationStrings {
  offer: string;
  progress: string;
  translating: string;
  notice: string;
  detail: string;
  failed: string;
  showOriginal: string;
  showTranslation: string;
}

type Phase =
  | "idle" // unsupported / unavailable / not decided yet: render nothing
  | "offer" // model must be downloaded first: needs a click
  | "downloading"
  | "translating"
  | "translated"
  | "original"
  | "failed";

/** Never descend into these inside a marked element: explicit opt-outs, link
 *  text (source hostnames), code, and non-content elements. */
const SKIP = '[translate="no"], a[href], code, pre, script, style, svg';
const CONCURRENCY = 4;
const HAS_LETTER = /\p{L}/u;

interface Entry {
  original: string;
  translated: string;
}

/**
 * Free, on-device translation of profile text with the browser's built-in
 * Translator API, for readers whose UI locale has no server-side translation.
 *
 * Only text inside elements marked `lang={from}` under <main> is touched;
 * quoted spans inside it stay verbatim. Renders nothing on the server and
 * decides everything after mount, so it can't cause a hydration mismatch.
 */
export default function BrowserTranslation({
  from,
  to,
  strings,
}: {
  /** The profile's content language: the `lang` value its text is marked with. */
  from: string;
  /** The UI locale to translate into. */
  to: string;
  strings: BrowserTranslationStrings;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const controller = useRef<Controller | null>(null);

  useEffect(() => {
    const api = getTranslatorApi();
    if (!api) return;
    const c = new Controller(api, from, to, setPhase, setProgress);
    controller.current = c;
    c.init();
    return () => {
      c.dispose();
      if (controller.current === c) controller.current = null;
    };
  }, [from, to]);

  if (phase === "idle") return null;

  const badge =
    "inline-flex items-center rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-600/20";
  const action =
    "text-xs font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900";

  let body;
  switch (phase) {
    case "offer":
      body = (
        <button
          type="button"
          className={`${badge} transition hover:bg-sky-100`}
          title={strings.detail}
          onClick={() => void controller.current?.start(true)}
        >
          {strings.offer}
        </button>
      );
      break;
    case "downloading":
      body = (
        <span className={badge} aria-busy="true">
          {fmt(strings.progress, {
            percent: progress === null ? "" : formatPercent(progress, to),
          }).trim()}
        </span>
      );
      break;
    case "translating":
      body = (
        <span className={badge} aria-busy="true">
          {strings.translating}
        </span>
      );
      break;
    case "translated":
      body = (
        <>
          <span className={badge} title={strings.detail}>
            {strings.notice}
          </span>
          <button
            type="button"
            className={action}
            onClick={() => controller.current?.showOriginal()}
          >
            {strings.showOriginal}
          </button>
          <p className="basis-full text-xs leading-relaxed text-slate-500">
            {strings.detail}
          </p>
        </>
      );
      break;
    case "original":
      body = (
        <button
          type="button"
          className={`${badge} transition hover:bg-sky-100`}
          title={strings.detail}
          onClick={() => controller.current?.showTranslation()}
        >
          {strings.showTranslation}
        </button>
      );
      break;
    case "failed":
      body = <span className="text-xs text-slate-500">{strings.failed}</span>;
      break;
  }

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5"
      role="status"
      aria-live="polite"
    >
      {body}
    </div>
  );
}

function formatPercent(fraction: number, lang: string): string {
  try {
    return new Intl.NumberFormat(lang, {
      style: "percent",
      maximumFractionDigits: 0,
    }).format(fraction);
  } catch {
    return `${Math.round(fraction * 100)} %`;
  }
}

/** Owns the translator, the DOM rewriting and the observer; React state is
 *  only told which phase to show. */
class Controller {
  private translator: BrowserTranslator | null = null;
  private readonly languages: TranslatorLanguages;
  private readonly cache = new Map<string, Promise<string>>();
  /** Original and translated text of every text node we rewrote. */
  private readonly entries = new WeakMap<Text, Entry>();
  private readonly pending = new Set<Text>();
  private observer: MutationObserver | null = null;
  private showing = false;
  /** Bumped on every show/hide so stale in-flight results are dropped. */
  private generation = 0;
  private disposed = false;
  private starting = false;
  private rescan: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly api: TranslatorStatic,
    private readonly from: string,
    private readonly to: string,
    private readonly setPhase: (phase: Phase) => void,
    private readonly setProgress: (fraction: number | null) => void,
  ) {
    // The API takes BCP 47 tags; the primary subtag is what it supports.
    this.languages = {
      sourceLanguage: from.split("-")[0],
      targetLanguage: to.split("-")[0],
    };
  }

  private get root(): Element {
    return document.querySelector("main") ?? document.body;
  }

  async init() {
    try {
      const availability = await this.api.availability(this.languages);
      if (this.disposed) return;
      if (availability === "available") await this.start();
      else if (availability === "downloadable" || availability === "downloading")
        this.setPhase("offer");
      // "unavailable" (or anything unknown): stay hidden; the page's
      // "Profile written in …" badge already tells the reader.
    } catch {
      /* unsupported language pair or API error: stay hidden */
    }
  }

  /** Create the translator (from a click when a download is needed: create()
   *  is the first await, so it runs inside the user gesture) and translate. */
  async start(fromClick = false) {
    if (this.disposed || this.starting) return;
    this.starting = true;
    try {
      if (!this.translator) {
        if (fromClick) {
          // A download is due: say so straight away, before any progress event.
          this.setProgress(null);
          this.setPhase("downloading");
        }
        let downloading = false;
        const translator = await this.api.create({
          ...this.languages,
          monitor: (monitor) => {
            monitor.addEventListener("downloadprogress", (event) => {
              if (this.disposed) return;
              const fraction = progressFraction(event);
              if (!downloading) {
                downloading = true;
                this.setPhase("downloading");
              }
              this.setProgress(fraction);
            });
          },
        });
        if (this.disposed) {
          translator.destroy?.();
          return;
        }
        this.translator = translator;
      }
      await this.showTranslation();
    } catch {
      if (this.disposed) return;
      this.restore();
      this.setPhase("failed");
    } finally {
      this.starting = false;
    }
  }

  async showTranslation() {
    if (!this.translator || this.disposed) return;
    this.showing = true;
    const generation = ++this.generation;
    this.setPhase("translating");
    this.observe();
    const { done, failed } = await this.translatePass(generation);
    if (this.disposed || generation !== this.generation) return;
    if (done === 0 && failed > 0) {
      this.restore();
      this.setPhase("failed");
    } else {
      this.setPhase("translated");
    }
  }

  showOriginal() {
    this.restore();
    this.setPhase("original");
  }

  dispose() {
    this.disposed = true;
    this.generation++;
    this.observer?.disconnect();
    this.observer = null;
    if (this.rescan) clearTimeout(this.rescan);
    try {
      this.translator?.destroy?.();
    } catch {
      /* already gone */
    }
    this.translator = null;
  }

  /** Tab switches, accordions and filters mount new profile text after the
   *  first pass: translate it as it appears while the translation is shown. */
  private observe() {
    if (this.observer || typeof MutationObserver === "undefined") return;
    this.observer = new MutationObserver((mutations) => {
      if (!this.showing || this.disposed) return;
      if (!mutations.some((m) => m.addedNodes.length > 0)) return;
      if (this.rescan) clearTimeout(this.rescan);
      this.rescan = setTimeout(() => {
        this.rescan = null;
        if (this.showing && !this.disposed)
          void this.translatePass(this.generation);
      }, 50);
    });
    // Only childList: our own edits (text and attributes) don't retrigger it.
    this.observer.observe(this.root, { childList: true, subtree: true });
  }

  /** Text nodes of marked, not-yet-translated elements. */
  private collect(): Text[] {
    const nodes: Text[] = [];
    const seen = new Set<Text>();
    const selector = `[lang="${cssEscape(this.from)}"]`;
    for (const el of this.root.querySelectorAll(selector)) {
      // The marked element may sit inside a link (a promise row): that's fine,
      // only opt-outs above it count. Inside it, skip links, code, etc.
      if (el.closest('[translate="no"]')) continue;
      const walker = document.createTreeWalker(
        el,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode: (node) => {
            if (node.nodeType === Node.TEXT_NODE)
              return node.nodeValue && HAS_LETTER.test(node.nodeValue)
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_SKIP;
            const child = node as Element;
            if (child === el) return NodeFilter.FILTER_SKIP;
            if (child.matches(SKIP)) return NodeFilter.FILTER_REJECT;
            // Text in another language (a nested quote, an already translated
            // element) is not ours to translate.
            const lang = child.getAttribute("lang");
            if (lang !== null && lang !== this.from) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_SKIP;
          },
        },
      );
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n as Text;
        if (seen.has(text) || this.pending.has(text)) continue;
        seen.add(text);
        nodes.push(text);
      }
    }
    return nodes;
  }

  private async translatePass(generation: number) {
    const queue = this.collect();
    let done = 0;
    let failed = 0;
    const worker = async () => {
      for (let node = queue.shift(); node; node = queue.shift()) {
        if (this.disposed || generation !== this.generation) return;
        const original = node.nodeValue ?? "";
        this.pending.add(node);
        try {
          const translated = await this.translateText(original);
          // Drop the result if the reader switched back, or React replaced
          // the text meanwhile.
          if (this.disposed || generation !== this.generation) return;
          if (node.nodeValue !== original || translated === original) continue;
          node.nodeValue = translated;
          this.entries.set(node, { original, translated });
          const el = node.parentElement?.closest(
            `[lang="${cssEscape(this.from)}"]`,
          );
          if (el) {
            el.setAttribute("lang", this.to);
            el.setAttribute("data-browser-translated", "");
          }
          done++;
        } catch {
          failed++;
        } finally {
          this.pending.delete(node);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return { done, failed };
  }

  /** Translate the unquoted parts of `text`; quoted spans stay verbatim. */
  private async translateText(text: string): Promise<string> {
    const parts = await Promise.all(
      splitQuoted(text).map((part) =>
        part.quoted ? part.text : this.translateSegment(part.text),
      ),
    );
    return parts.join("");
  }

  /** Translate one segment, keeping its surrounding whitespace. */
  private translateSegment(segment: string): Promise<string> {
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(segment);
    const [, lead, core, trail] = match ?? ["", "", segment, ""];
    if (!HAS_LETTER.test(core)) return Promise.resolve(segment);
    let result = this.cache.get(core);
    if (!result) {
      const translator = this.translator;
      if (!translator) return Promise.reject(new Error("no translator"));
      result = translator.translate(core);
      // Don't cache failures: a later pass may succeed.
      result.catch(() => this.cache.delete(core));
      this.cache.set(core, result);
    }
    return result.then((t) => lead + t.trim() + trail);
  }

  /** Put the original text back wherever our translation is still shown. */
  private restore() {
    this.showing = false;
    this.generation++;
    if (this.rescan) clearTimeout(this.rescan);
    for (const el of this.root.querySelectorAll("[data-browser-translated]")) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n as Text;
        const entry = this.entries.get(text);
        if (entry && text.nodeValue === entry.translated)
          text.nodeValue = entry.original;
      }
      el.setAttribute("lang", this.from);
      el.removeAttribute("data-browser-translated");
    }
  }
}

function cssEscape(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}
