type Props = {
  title: string;
  image?: string;
  imageAlt?: string;
  imagePosition?: "top" | "center" | "bottom";
  subtitle?: string;
  eyebrow?: string;
  variant?: "home" | "page" | "lesson";
};

export function ReaderHero({ title, image, imageAlt, imagePosition, subtitle, eyebrow, variant = "page" }: Props) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      {image && <img src={image} alt={imageAlt ?? title} style={imagePosition ? { objectPosition: imagePosition } : undefined} />}
      <div className="hero-content">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1 id="hero-title">{title}</h1>
        {subtitle && (variant === "home" ? <blockquote className="hero-verse">{subtitle}</blockquote> : <p>{subtitle}</p>)}
      </div>
    </section>
  );
}
