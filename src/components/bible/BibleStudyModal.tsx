import { useEffect, useMemo, useRef, useState } from "react";
import { getPassage, getBibleUrl, getBibleVersions } from "@lib/bibleAdapter";
import { getCommentary } from "@lib/commentaryAdapter";
import type { BiblePassage, BibleReference, BibleVersion, CommentaryEntry } from "@app-types/bible";
import { siteConfig, type ReaderSettings } from "@data/siteConfig";

const DEFAULT_BIBLE_VERSION = "rva2015";
const FALLBACK_BIBLE_VERSIONS: BibleVersion[] = [
  { id: DEFAULT_BIBLE_VERSION, name: "Reina Valera Actualizada 2015", short: "RVA2015", lang: "es" },
];

type Props = {
  reference: BibleReference | null;
  onClose: () => void;
  appearance?: "default" | "santa-biblia";
  settings?: ReaderSettings;
  referenceNavigation?: {
    label: string;
    onPrevious?: () => void;
    onNext?: () => void;
  };
};

export function BibleStudyModal({ reference, onClose, appearance = "default", referenceNavigation, settings = siteConfig.readers }: Props) {
  const [activeTab, setActiveTab] = useState<"bible" | "commentary">("bible");
  const credit = activeTab === "commentary" ? settings?.commentaryCredit : settings?.bibleCredit;
  const [passage, setPassage] = useState<BiblePassage | null>(null);
  const [selectedVersion, setSelectedVersion] = useState(DEFAULT_BIBLE_VERSION);
  const [versions, setVersions] = useState<BibleVersion[]>(FALLBACK_BIBLE_VERSIONS);
  const [commentary, setCommentary] = useState<CommentaryEntry[]>([]);
  const [passageStatus, setPassageStatus] = useState("Cargando texto bíblico...");
  const [commentaryStatus, setCommentaryStatus] = useState("Cargando comentario bíblico...");
  const [bibleUrl, setBibleUrl] = useState("https://www.santabiblia.cloud");
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!reference) return;
    let mounted = true;
    document.body.classList.add("modal-open");
    if (appearance !== "santa-biblia" || !dialogRef.current?.contains(document.activeElement)) closeRef.current?.focus();
    if (appearance === "santa-biblia") {
      const body = dialogRef.current?.querySelector<HTMLElement>(".modal-body");
      if (body) body.scrollTop = 0;
    }
    setActiveTab("bible");
    setPassage(null);
    setCommentary([]);
    setPassageStatus("Cargando texto bíblico...");
    setCommentaryStatus("Cargando comentario bíblico...");
    getBibleVersions()
      .then((availableVersions) => {
        if (!mounted) return;
        setVersions(availableVersions);
        setSelectedVersion((current) => (
          availableVersions.some((version) => version.id === current)
            ? current
            : availableVersions[0]?.id ?? DEFAULT_BIBLE_VERSION
        ));
      })
      .catch(() => {
        if (!mounted) return;
        setVersions(FALLBACK_BIBLE_VERSIONS);
        setSelectedVersion((current) => (
          FALLBACK_BIBLE_VERSIONS.some((version) => version.id === current)
            ? current
            : DEFAULT_BIBLE_VERSION
        ));
      });

    getBibleUrl(reference.book, reference.chapter)
      .then((url: string) => {
        if (mounted) setBibleUrl(url);
      })
      .catch(() => {
        // El enlace externo es accesorio y no debe afectar la lectura local.
      });

    getCommentary(reference)
      .then((nextCommentary) => {
        if (!mounted) return;
        setCommentary(nextCommentary);
        setCommentaryStatus("");
      })
      .catch(() => {
        if (!mounted) return;
        setCommentaryStatus("No fue posible cargar el comentario bíblico. Intenta nuevamente.");
      });

    return () => {
      mounted = false;
      document.body.classList.remove("modal-open");
    };
  }, [appearance, reference]);

  useEffect(() => {
    if (!reference) return;
    let mounted = true;
    setPassage(null);
    setPassageStatus("Cargando texto bíblico...");
    getPassage(reference, selectedVersion)
      .then((nextPassage) => {
        if (!mounted) return;
        setPassage(nextPassage);
        setPassageStatus("");
      })
      .catch(() => {
        if (!mounted) return;
        setPassageStatus("No fue posible cargar el texto bíblico. Intenta nuevamente.");
      });
    return () => {
      mounted = false;
    };
  }, [reference, selectedVersion]);

  useEffect(() => {
    if (!reference) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, reference]);

  // The beliefs reader opts into a contained keyboard focus cycle. Existing
  // lesson readers retain their current modal behaviour and markup.
  useEffect(() => {
    if (!reference || appearance !== "santa-biblia") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], select:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.getClientRects().length > 0 && element.getAttribute("aria-hidden") !== "true");
    const keepFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target)) closeRef.current?.focus();
    };
    const cycleFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0];
      const last = elements.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("focusin", keepFocus);
    window.addEventListener("keydown", cycleFocus);
    return () => {
      document.removeEventListener("focusin", keepFocus);
      window.removeEventListener("keydown", cycleFocus);
    };
  }, [appearance, reference]);

  const passageText = useMemo(
    () => passage?.verses.map((verse) => `${verse.number} ${verse.text}`).join("\n") ?? "",
    [passage],
  );

  if (!reference) return null;

  const copyPassage = async () => {
    await navigator.clipboard?.writeText(
      `${reference.display}\n${passageText}\n\n🔗 Escuela Sabática\n${location.origin}`
    );
  };

  const sharePassage = async () => {
    const data = {
      title: reference.display,
      text: `${passageText}\n\n📖 Escuela Sabática`,
      url: location.origin,
    };
    if (navigator.share) await navigator.share(data);
    else await navigator.clipboard?.writeText(`${data.title}\n${data.text}\n${location.origin}`);
  };

  return (
    <div className={appearance === "santa-biblia" ? "modal-backdrop modal-backdrop--santa-biblia" : "modal-backdrop"} onMouseDown={onClose}>
      <section
        className={appearance === "santa-biblia" ? "bible-modal bible-modal--santa-biblia" : "bible-modal"}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bible-modal-title"
        aria-describedby={referenceNavigation ? "bible-reference-navigation-label" : undefined}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="bible-modal-title">{reference.display}</h2>
          <button ref={closeRef} className="icon-button" type="button" onClick={onClose} aria-label="Cerrar modal">
            ×
          </button>
        </header>

        {referenceNavigation && (
          <nav className="bible-reference-navigation" aria-label="Pasajes de esta referencia">
            <button type="button" onClick={referenceNavigation.onPrevious} disabled={!referenceNavigation.onPrevious} aria-label="Pasaje anterior">
              <span aria-hidden="true">←</span>
            </button>
            <p id="bible-reference-navigation-label" role="status" aria-live="polite" aria-atomic="true">{referenceNavigation.label}</p>
            <button type="button" onClick={referenceNavigation.onNext} disabled={!referenceNavigation.onNext} aria-label="Pasaje siguiente">
              <span aria-hidden="true">→</span>
            </button>
          </nav>
        )}

        <div className="modal-tabs" role="tablist" aria-label="Contenido de referencia bíblica">
          <button
            type="button"
            className={activeTab === "bible" ? "active" : undefined}
            onClick={() => setActiveTab("bible")}
            role="tab"
            aria-selected={activeTab === "bible"}
          >
            Biblia
          </button>
          <button
            type="button"
            className={activeTab === "commentary" ? "active" : undefined}
            onClick={() => setActiveTab("commentary")}
            role="tab"
            aria-selected={activeTab === "commentary"}
          >
            Comentario
          </button>
        </div>

        <div className="modal-body">
          {activeTab === "bible" && (
            <>
              <select
                className="version-select"
                aria-label="Versión bíblica"
                value={selectedVersion}
                onChange={(event) => setSelectedVersion(event.target.value)}
              >
                {versions.map((version) => (
                  <option key={version.id} value={version.id} title={version.name}>
                    {version.short}{version.lang === "en" ? " · English" : ""}
                  </option>
                ))}
              </select>
              {passageStatus && <p role="status">{passageStatus}</p>}
              {!passageStatus && passage && (
                <div className="passage">
                  {passage.verses.map((verse) => (
                    <p key={verse.number}>
                      <span className="verse-number">{verse.number}</span>
                      {verse.text}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === "commentary" && commentaryStatus && <p role="status">{commentaryStatus}</p>}
          {!commentaryStatus && activeTab === "commentary" && (
            <div className="passage">
              {commentary.length > 0 ? (
                <>
                  {commentary.length > 1 && (
                    <p className="commentary-range-header">{reference.display}</p>
                  )}
                  {commentary.map((entry, i) => (
                    <article className="commentary-entry" key={`${entry.source ?? reference.display}-${i}`}>
                      {commentary.length > 1 && (
                        <span className="verse-number">{entry.verse ?? (reference.verseStart ? reference.verseStart + i : i + 1)}</span>
                      )}
                      {entry.blocks?.length ? entry.blocks.map((block, blockIndex) => (
                        block.type === "heading"
                          ? <h3 key={`${block.text}-${blockIndex}`}>{block.text}</h3>
                          : <p key={`${block.text}-${blockIndex}`}>{block.text}</p>
                      )) : <p>{entry.content}</p>}
                      {commentary.length === 1 && entry.source && (
                        <p className="muted">{entry.source}</p>
                      )}
                    </article>
                  ))}
                </>
              ) : (
                <p>No encontramos comentario disponible para esta referencia.</p>
              )}
            </div>
          )}
        </div>

        <footer className="modal-actions">
          <button type="button" onClick={copyPassage}>Copiar</button>
          <button type="button" onClick={sharePassage}>Compartir</button>
          <a href={bibleUrl} target="_blank" rel="noopener noreferrer">Abrir en Biblia</a>
          <p className="bible-source">
            {credit && <>{credit}<br /></>}
            <span>Gentileza de </span>
            <a href="https://www.santabiblia.cloud" target="_blank" rel="noopener noreferrer">
              www.santabiblia.cloud
            </a>
          </p>
        </footer>
      </section>
    </div>
  );
}
