import type { Quarter } from "@app-types/lesson";
import { ManuscriptReader } from "@components/lesson/ManuscriptReader";

type IntroQuarter = Pick<Quarter, "id" | "title" | "description" | "coverImage" | "introduction">;

export function introductionDetails(quarter: IntroQuarter): NonNullable<Quarter["introduction"]> {
  return quarter.introduction ?? (quarter.id === "2026-q3" ? {
    subtitle: "Primera y Segunda a los Corintios",
    videoUrl: "/videos/invitacion-estudio-corintios.mp4",
    videoCaption: "Adenilton T. de Aguiar presenta los 13 temas del trimestre",
  } : {});
}

export function introReaderImage(quarter: IntroQuarter) {
  const historicalQuarter = quarter.id === "2026-q3" || quarter.id === "2026-q4";
  return quarter.coverImage ?? (historicalQuarter ? introductionDetails(quarter).image : undefined);
}

export function QuarterIntroduction({ quarter }: { quarter: IntroQuarter }) {
  const intro = introductionDetails(quarter);
  // Q3 has a historical byline in the final paragraph rather than a field.
  const paragraphs = quarter.description.split(/\n\n/);
  const historicByline = quarter.id === "2026-q3" && !intro.contentSource ? paragraphs.pop()?.trim() : "";
  const byline = intro.author || historicByline;
  const bioStart = intro.author && intro.authorBio?.startsWith(intro.author + " ")
    ? intro.authorBio.slice(intro.author.length).trimStart() : null;
  const biography = bioStart ? bioStart[0].toLocaleUpperCase("es-CL") + bioStart.slice(1) : intro.authorBio;
  if (!quarter.description.trim() && !intro.image && !intro.videoUrl && !byline && !intro.authorBio) return null;
  return (
    <>
      <section className="manuscript" aria-label="Resumen del trimestre" id="introduccion">
        <div className="manuscript-inner">
          <h2>Introducción</h2>
          <h3 className="manuscript-subtitle">{intro.subtitle || quarter.title}</h3>
          {intro.image && <img className="manuscript-image" src={intro.image} alt={intro.imageAlt || ("Imagen de la introducción: " + (intro.subtitle || quarter.title))} loading="lazy" />}
          {paragraphs.filter(part => part.trim()).map((paragraph, index) => (
            <ManuscriptReader key={index} text={paragraph.trim()} images={intro.readingImages} />
          ))}
          {byline && <p className="manuscript-author">{byline}</p>}
          {biography && <p>{biography}</p>}
        </div>
      </section>
      <div className="section-separator" />
      {intro.videoUrl && <section className="intro-video" aria-label="Video introductorio del autor">
        <div className="section-heading">
          <h2 className="lessons-title">Invitación del autor</h2>
          <span className="muted">{intro.videoCaption}</span>
        </div>
        <video controls preload="metadata" playsInline className="intro-video-player" poster={quarter.coverImage}>
          <source src={intro.videoUrl} type="video/mp4" />
        </video>
      </section>}
    </>
  );
}
