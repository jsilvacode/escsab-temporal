import { SiteBrand } from "@components/layout/SiteBrand";
import { SidebarBanners } from "@components/layout/SidebarBanners";
import { defaultSidebarBanners, siteBrand } from "@data/siteAppearance.mjs";
import { siteConfig, siteThemeStyle, type SiteConfig } from "@data/siteConfig";
import { useEffect, useState } from "react";
import { AudioPlayer } from "@components/audio/AudioPlayer";
import { ReaderHero } from "@components/layout/ReaderHero";
import { DailyReading } from "@components/lesson/DailyReading";
import { ReaderLessonCard } from "@components/lesson/ReaderLessonCard";
import { LibraryMaterials } from "@components/resources/LibraryMaterials";
import { PlacedStudyResources } from "@components/resources/PlacedStudyResources";
import { legacyLessonResource, quarterResourceList, readingAudio, studyMaterialGroups } from "@lib/resourcePlacements";
import { ArticleModal } from "@components/resources/ArticleModal";
import { introReaderImage, QuarterIntroduction } from "./QuarterIntroduction";
import { formatReadingDate, lessonEyebrow } from "@lib/readerLabels";
import { lessonUrl, quarterUrl, resourcesUrl } from "@lib/quarterRoutes";
import type { Quarter } from "@app-types/lesson";

type Location = { lessonId?: string; dayId?: string; section?: string };
type Props = { quarter: Quarter; target: Location; draftArticles?: Record<string, string>; site?: SiteConfig };

export function EditorialReader({ quarter, target, draftArticles, site }: Props) {
  const home = quarterUrl(quarter.id);
  const [place, setPlace] = useState(target);
  const lesson = quarter.lessons.find(item => item.id === place.lessonId);
  const dayIndex = lesson ? Math.max(0, lesson.days.findIndex(day => day.id === place.dayId)) : 0;
  const day = lesson?.days[dayIndex];
  const materials = quarterResourceList(quarter);
  const friday = lesson && legacyLessonResource(materials, lesson.number, "friday-reading");
  const audio = lesson && day && readingAudio(materials, lesson.number, day);
  const study = lesson && day
    ? studyMaterialGroups(materials, (site ?? siteConfig).widgets, quarter.id, lesson.number, day)
    : { named: [], general: [] };
  const library = resourcesUrl(quarter.id);

  useEffect(() => {
    if (place.section === "introduccion") document.getElementById("introduccion")?.scrollIntoView();
    else window.scrollTo({ top: 0 });
  }, [place]);

  if (target.section === "apariencia" && site) {
    return (
      <div className="content-wrap" style={siteThemeStyle(site.theme)}>
        <h1>Marca y banners</h1>
        <div className="preview-site-brand"><SiteBrand {...siteBrand(site)} /></div>
        {site.appearance?.sidebarBanners?.length === 0 ? <p>Sin banners laterales.</p>
          : <div className="preview-site-banners"><SidebarBanners banners={site.appearance?.sidebarBanners ?? defaultSidebarBanners} /></div>}
      </div>
    );
  }

  return (
    <div className="content-wrap" onClick={event => {
      const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!anchor) {
        const article = (event.target as Element).closest<HTMLElement>("[data-article-url]");
        if (article) window.dispatchEvent(new CustomEvent("open-article", {
          detail: { url: article.dataset.articleUrl, title: article.dataset.articleTitle },
        }));
        return;
      }
      const address = new URL(anchor.href);
      const path = address.pathname.replace(/\/$/, "");
      if (address.origin === location.origin && path === library) {
        event.preventDefault();
        setPlace({ section: "biblioteca" });
      } else if (address.origin === location.origin && path === home) {
        event.preventDefault();
        setPlace({ section: address.hash === "#introduccion" ? "introduccion" : "portada" });
      } else if (address.origin === location.origin && path.startsWith(home + "/lecciones/")) {
        event.preventDefault();
        const [lessonId, dayId] = path.slice((home + "/lecciones/").length).split("/");
        setPlace({ lessonId, dayId });
      }
    }}>
      {place.section === "biblioteca" ? <>
        <nav className="breadcrumb" aria-label="Trimestre"><a href={home}>{quarter.dateRange}</a><span>›</span><span>Biblioteca</span></nav>
        <LibraryMaterials resources={materials} collections={quarter.libraryCollections} />
      </> : lesson && day ? <>
        <ReaderHero variant="lesson" title={lesson.title} image={lesson.image} subtitle={lesson.summary} eyebrow={lessonEyebrow(lesson.number, lesson.endDate)} />
        <div className="daily-layout">
          <div>
            <nav className="breadcrumb" aria-label="Ruta">
              <a href={home}>{quarter.dateRange}</a><span>›</span><span>{lesson.title}</span><span>›</span>
              <span>{day.dayName} {formatReadingDate(day.date)}</span>
            </nav>
            <h1 className="daily-title">{day.title}</h1>
            {day.image && <img className="daily-image" src={day.image} alt={day.title} />}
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
              previousDay={lesson.days[dayIndex - 1]} nextDay={lesson.days[dayIndex + 1]} fridayResource={friday} />
          </div>
          {(study.general.length > 0 || study.named.length > 0 || materials.length > 0) && <aside className="right-rail" aria-label="Material complementario">
            {study.named.map(group => <PlacedStudyResources key={group.id} title={group.title} resources={group.resources} />)}
            <PlacedStudyResources resources={study.general} />
            <section className="study-widget"><a className="resource-all-link" href={library}>Biblioteca de recursos →</a></section>
          </aside>}
        </div>
      </> : <>
        <nav className="breadcrumb" aria-label="Trimestre"><span>Trimestres</span><span>›</span><span>{quarter.dateRange}</span></nav>
        <ReaderHero variant="home" title={quarter.title} image={introReaderImage(quarter)}
          eyebrow={"Temas del trimestre · " + quarter.dateRange} subtitle={quarter.keyVerse ? quarter.keyVerse.text + " — " + quarter.keyVerse.reference.display : quarter.subtitle} />
        <QuarterIntroduction quarter={quarter} />
        <a className="resource-all-link" href={library}>Biblioteca de recursos →</a>
        {place.section === "introduccion" && !quarter.description.trim() && <p>Introducción pendiente.</p>}
        <div className="section-separator" />
        <section aria-labelledby="lessons-heading">
          <div className="section-heading"><h2 id="lessons-heading" className="lessons-title">Lecciones del trimestre</h2></div>
          <div className="lessons-grid">
            {quarter.lessons.map(lesson => <ReaderLessonCard key={lesson.id} lesson={lesson} quarterId={quarter.id} active={lesson.number === 1} />)}
          </div>
        </section>
      </>}
      <ArticleModal draftArticles={draftArticles} />
    </div>
  );
}
