interface IllustrationProps {
  readonly label: string;
}

export function RecipeFallbackArt({ label }: IllustrationProps) {
  return (
    <div
      aria-label={label}
      className="recipe-fallback"
      role="img"
    >
      <svg
        aria-hidden="true"
        fill="none"
        focusable="false"
        viewBox="0 0 420 280"
      >
        <rect fill="var(--art-fallback-ground)" height="280" width="420" />
        <path
          d="M0 222c93-47 173-44 241 9 58 45 115 48 179 19v30H0v-58Z"
          fill="var(--art-fallback-wave)"
        />
        <circle cx="210" cy="140" fill="var(--art-paper-warm)" r="82" />
        <path
          d="M148 137h124c-4 48-27 74-62 74s-58-26-62-74Z"
          fill="var(--art-ink-soft)"
        />
        <ellipse cx="210" cy="139" fill="var(--art-gold-pale)" rx="62" ry="18" />
        <path
          d="M164 134c25-27 42-24 53-2 13-28 31-27 53 1-37 15-72 16-106 1Z"
          fill="var(--art-leaf-light)"
        />
        <circle cx="189" cy="134" fill="var(--art-coral)" r="10" />
        <circle cx="238" cy="129" fill="var(--art-coral)" r="12" />
        <path
          d="M210 58c-28 17-33 41-14 63 29-16 36-37 14-63Z"
          fill="var(--art-leaf)"
        />
        <path
          d="M210 67c2 21 1 39-4 55"
          stroke="var(--art-paper-warm)"
          strokeLinecap="round"
          strokeWidth="4"
        />
        <path
          d="m92 74 7 16 16 7-16 7-7 16-7-16-16-7 16-7 7-16ZM337 68l5 11 11 5-11 5-5 11-5-11-11-5 11-5 5-11Z"
          fill="var(--art-paper)"
        />
      </svg>
      <span aria-hidden="true" className="recipe-fallback__label">
        OCRecipe kitchen
      </span>
    </div>
  );
}

export function EmptyCollectionArt() {
  return (
    <div aria-hidden="true" className="empty-art">
      <svg fill="none" focusable="false" viewBox="0 0 180 150">
        <path
          d="M39 40h91a12 12 0 0 1 12 12v70a12 12 0 0 1-12 12H39a12 12 0 0 1-12-12V52a12 12 0 0 1 12-12Z"
          fill="var(--art-paper)"
          stroke="var(--art-ink-soft)"
          strokeWidth="3"
        />
        <path
          d="M47 55h75M47 77h48M47 96h61"
          stroke="var(--art-neutral)"
          strokeLinecap="round"
          strokeWidth="7"
        />
        <circle cx="125" cy="113" fill="var(--art-coral)" r="22" />
        <path
          d="M125 101v24M113 113h24"
          stroke="var(--art-paper)"
          strokeLinecap="round"
          strokeWidth="5"
        />
        <path
          d="M87 40c-7-16-1-28 18-36-1 18-7 30-18 36Z"
          fill="var(--art-leaf-light)"
        />
        <path
          d="M87 40c12-18 27-23 45-13-12 14-27 19-45 13Z"
          fill="var(--art-leaf)"
        />
      </svg>
    </div>
  );
}
