import { useEffect, useRef, useState, type MouseEvent } from "react";
import { SiteHeader, SiteSidebar, SiteMobileNavigation, SiteFooter } from "@components/layout/SiteChrome";
import { setupSiteMenu } from "@components/layout/siteMenu";
import { pageMetadata, quarterCoverImage } from "@data/siteAppearance.mjs";
import { siteConfig, siteThemeStyle, type NavSection, type SiteConfig } from "@data/siteConfig";
import { AudioPlayer } from "@components/audio/AudioPlayer";
import BeliefsPage from "@components/beliefs/BeliefsPage";
import { ReaderHero } from "@components/layout/ReaderHero";
import { StudyWidgets } from "@components/layout/StudyWidgets";
import { DailyReading } from "@components/lesson/DailyReading";
import { ReaderLessonCard } from "@components/lesson/ReaderLessonCard";
import { legacyLessonResource, quarterResourceList, readingAudio } from "@lib/resourcePlacements";
import { ArticleModal } from "@components/resources/ArticleModal";
import { QuarterIntroduction } from "./QuarterIntroduction";
import { LibraryPageBody } from "./LibraryPageBody";
import { QuarterArchive, type ArchiveEntry } from "./QuarterArchive";
import { formatReadingDate, lessonEyebrow } from "@lib/readerLabels";
import { lessonUrl, quarterUrl, resourcesUrl } from "@lib/quarterRoutes";
import type { Quarter } from "@app-types/lesson";

type Location = { lessonId?: string; dayId?: string; section?: string; beliefSlug?: string };
type Props = { quarter: Quarter; target: Location; draftArticles?: Record<string, string>; site?: SiteConfig; archive?: ArchiveEntry[] };

export function EditorialReader({ quarter, target, draftArticles, site = siteConfig, archive = [] }: Props) {
  const shell = useRef<HTMLDivElement>(null);
  const home = quarterUrl(quarter.id);
  const library = resourcesUrl(quarter.id);
  const [place, setPlace] = useState(target);
  const lesson = quarter.lessons.find(item => item.id === place.lessonId);
  const dayIndex = lesson ? Math.max(0, lesson.days.findIndex(day => day.id === place.dayId)) : 0;
  const day = lesson?.days[dayIndex];
  const materials = quarterResourceList(quarter);
  const friday = lesson && legacyLessonResource(materials, lesson.number, "friday-reading");
  const audio = lesson && day && readingAudio(materials, lesson.number, day);
  const activeSection: NavSection = place.section === "biblioteca" ? "resources" : place.section === "creencias" ? "beliefs"
    : place.section === "archivo" ? "archive" : lesson || place.section === "lecciones" ? "lessons" : "home";
  const navContext = ["archive", "beliefs"].includes(activeSection) ? undefined : quarter.id;

  useEffect(() => {
    if (shell.current) return setupSiteMenu(shell.current);
  }, []);
  useEffect(() => {
    const anchor = place.section === "introduccion" ? "introduccion" : place.section === "lecciones" ? "lessons-heading" : "";
    if (anchor) document.getElementById(anchor)?.scrollIntoView();
    else if (place.section === "pie") (document.getElementById("featured-heading") ?? document.querySelector(".site-footer"))?.scrollIntoView();
    else window.scrollTo({ top: 0 });
  }, [place]);

  function follow(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const element = event.target as Element;
    const anchor = element.closest<HTMLAnchorElement>("a[href]");
    if (!anchor) {
      const article = element.closest<HTMLElement>("[data-article-url]");
      if (article) window.dispatchEvent(new CustomEvent("open-article", {
        detail: { url: article.dataset.articleUrl, title: article.dataset.articleTitle },
      }));
      return;
    }
    const address = new URL(anchor.href);
    if (address.origin !== location.origin || anchor.hasAttribute("download") || anchor.target === "_blank") return;
    const path = address.pathname.replace(/\/$/, "");
    let next: Location | undefined;
    if (path === library || path === "/recursos") next = { section: "biblioteca" };
    else if (path === "/trimestres") next = { section: "archivo" };
    else if (path === "/creencias" || path.startsWith("/creencias/")) {
      next = { section: "creencias", beliefSlug: path.split("/")[2] };
    } else if (path === home || path === "") {
      next = { section: address.hash === "#introduccion" ? "introduccion" : address.hash === "#lessons-heading" ? "lecciones" : "portada" };
    } else if (path.startsWith(home + "/lecciones/")) {
      const [lessonId, dayId] = path.slice((home + "/lecciones/").length).split("/");
      next = { lessonId, dayId };
    }
    if (next) {
      event.preventDefault();
      setPlace(next);
    }
  }

  return (
    <div className="app-shell" ref={shell} style={siteThemeStyle(site.theme)} onClick={follow}>
      <SiteHeader site={site} />
      <div className="layout-frame">
        <SiteSidebar site={site} quarterId={navContext} activeSection={activeSection} />
        <main className="main-content" aria-label="Página del lector">
          <div className="content-wrap">
            {place.section === "identidad" ? <SharingPreview site={site} quarter={quarter} />
              : place.section === "archivo" ? <QuarterArchive site={site} entries={archive} />
              : place.section === "creencias" ? <BeliefsPage slug={place.beliefSlug} presentation={site.beliefs} readerSettings={site.readers}
                onNavigate={beliefSlug => setPlace({ section: "creencias", beliefSlug })} />
              : place.section === "biblioteca" ? <LibraryPageBody quarter={quarter} site={site} resources={materials} />
              : lesson && day ? <>
                <ReaderHero variant="lesson" title={lesson.title} image={lesson.image} imageAlt={lesson.imageAlt}
                  subtitle={lesson.summary} eyebrow={lessonEyebrow(lesson.number, lesson.endDate)} />
                <div className="daily-layout">
                  <div>
                    <nav className="breadcrumb" aria-label="Ruta">
                      <a href={home}>{quarter.dateRange}</a><span>›</span><span>{lesson.title}</span><span>›</span>
                      <span>{day.dayName} {formatReadingDate(day.date)}</span>
                    </nav>
                    <h1 className="daily-title">{day.title}</h1>
                    {day.subtitle && <p className="daily-subtitle">{day.subtitle}</p>}
                    {day.image && <img className="daily-image" src={day.image} alt={day.imageAlt ?? "Imagen de lectura: " + day.title} />}
                    <nav className="compact-days" aria-label="Días de la lección">
                      {lesson.days.map(item => <a key={item.id} className={"compact-day" + (item.id === day.id ? " active" : "")}
                        href={lessonUrl(quarter.id, lesson.id, item.id)} aria-current={item.id === day.id ? "page" : undefined}>{item.dayName}</a>)}
                    </nav>
                    <select className="day-select" aria-label="Seleccionar día" value={day.id}
                      onChange={event => setPlace({ lessonId: lesson.id, dayId: event.target.value })}>
                      {lesson.days.map(item => <option key={item.id} value={item.id}>{item.dayName}</option>)}
                    </select>
                    <AudioPlayer key={day.id} audio={audio} />
                    {!day.contentMarkdown?.trim() && !day.contentBlocks?.length && <p>Lectura pendiente.</p>}
                    <DailyReading key={lesson.id + day.id} quarterId={quarter.id} lesson={lesson} day={day}
                      previousDay={lesson.days[dayIndex - 1]} nextDay={lesson.days[dayIndex + 1]} fridayResource={friday} readerSettings={site.readers} />
                  </div>
                  <StudyWidgets quarter={quarter} lesson={lesson} activeDay={day} resources={materials} widgets={site.widgets} />
                </div>
              </> : <>
                <nav className="breadcrumb" aria-label="Trimestre"><a href="/trimestres">Trimestres</a><span>›</span><span>{quarter.dateRange}</span></nav>
                <ReaderHero variant="home" title={quarter.title} image={quarterCoverImage(quarter)} imageAlt={quarter.coverImageAlt} imagePosition={quarter.coverPosition}
                  eyebrow={"Temas del trimestre · " + quarter.dateRange} subtitle={quarter.keyVerse ? quarter.keyVerse.text + " — " + quarter.keyVerse.reference.display : quarter.subtitle} />
                <QuarterIntroduction quarter={quarter} readerSettings={site.readers} />
                {place.section === "introduccion" && !quarter.description.trim() && <p>Introducción pendiente.</p>}
                <div className="section-separator" />
                <section aria-labelledby="lessons-heading">
                  <div className="section-heading"><h2 id="lessons-heading" className="lessons-title">Lecciones del trimestre</h2></div>
                  <div className="lessons-grid">
                    {quarter.lessons.map(lesson => <ReaderLessonCard key={lesson.id} lesson={lesson} quarterId={quarter.id} active={lesson.number === 1} />)}
                  </div>
                </section>
              </>}
            <ArticleModal draftArticles={draftArticles} settings={site.readers} />
          </div>
          <SiteFooter site={site} />
        </main>
      </div>
      <SiteMobileNavigation site={site} quarterId={navContext} activeSection={activeSection} />
    </div>
  );
}

function SharingPreview({ site, quarter }: { site: SiteConfig; quarter: Quarter }) {
  const metadata = pageMetadata(site, { title: quarter.title + " | Escuela Sabática", path: "/",
    description: quarter.description?.split("\n\n")[0]?.slice(0, 200), image: quarterCoverImage(quarter) });
  return <section className="sharing-preview">
    <h1>Vista al compartir</h1>
    <article className="sharing-card">
      <img className="sharing-image" src={metadata.image} alt={metadata.imageAlt} />
      <div>
        <p className="sharing-domain"><img src={metadata.favicon} alt="" width="24" height="24" />{location.hostname}</p>
        <h2>{metadata.title}</h2><p>{metadata.description}</p>
      </div>
    </article>
  </section>;
}
