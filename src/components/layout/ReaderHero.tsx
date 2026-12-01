type Props = {
  title: string;
  image?: string;
  subtitle?: string;
  eyebrow?: string;
  variant?: "home" | "page" | "lesson";
};

export function ReaderHero({ title, image, subtitle, eyebrow, variant = "page" }: Props) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      {image && <img src={image} alt={title} />}
      <div className="hero-content">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1 id="hero-title">{title}</h1>
        {subtitle && (variant === "home" ? <blockquote className="hero-verse">{subtitle}</blockquote> : <p>{subtitle}</p>)}
      </div>
    </section>
  );
}
