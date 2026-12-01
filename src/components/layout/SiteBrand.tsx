type Props = { name: string; tagline: string; logo: string };

export function SiteBrand({ name, tagline, logo }: Props) {
  return (
    <a className="brand" href="/" aria-label={"Ir al inicio de " + name}>
      <span className="brand-icon" aria-hidden="true">
        {logo ? <img className="brand-logo" src={logo} alt="" /> : <svg viewBox="0 0 24 24" fill="none" width="20" height="20">
          <path d="M4 7.5c2.7.1 5.1.8 7 2.2v9.1c-2-1.3-4.4-2-7-2.1V7.5Z" stroke="currentColor" strokeWidth="1.8" />
          <path d="M20 7.5c-2.7.1-5.1.8-7 2.2v9.1c2-1.3 4.4-2 7-2.1V7.5Z" stroke="currentColor" strokeWidth="1.8" />
          <path d="M12 4.3c.9 1.1 1.2 2.2 1 3.5M15.6 3.7c.4 1.6-.1 3-1.4 4.1" stroke="#D4AF37" strokeWidth="1.7" strokeLinecap="round" />
        </svg>}
      </span>
      <span className="brand-divider" aria-hidden="true"></span>
      <span className="brand-text">
        <span className="brand-title">{name}</span>
        {tagline && <span className="brand-subtitle">{tagline}</span>}
      </span>
    </a>
  );
}
