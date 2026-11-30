import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const iconDefaults = {
  "aria-hidden": true,
  fill: "none",
  focusable: "false",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  strokeWidth: 1.8,
  viewBox: "0 0 24 24"
} as const;

export function ArrowRightIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="M5 12h14M14 7l5 5-5 5" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 1.8" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="m7 7 10 10M17 7 7 17" />
    </svg>
  );
}

/** Displays the GitHub mark for a repository link. */
export function GitHubIcon(props: IconProps) {
  return (
    <svg
      aria-hidden="true"
      fill="currentColor"
      focusable="false"
      viewBox="0 0 24 24"
      {...props}
    >
      <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
    </svg>
  );
}

export function LeafIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="M19.5 4.5C12 4.5 6.5 7.4 5 12.2c-1.1 3.4 1.4 6.5 4.7 5.8 5.4-1.1 7.9-7.1 9.8-13.5Z" />
      <path d="M5 20c2.5-5.2 6.4-8.6 11.5-11" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="M20 8v5h-5M4.7 16A8 8 0 0 0 18 17M4 16v-5h5M19.3 8A8 8 0 0 0 6 7" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

export function SparkIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <path d="M12 3.5c.6 4.5 2 6 6.5 6.5-4.5.6-6 2-6.5 6.5-.6-4.5-2-6-6.5-6.5 4.5-.6 6-2 6.5-6.5Z" />
      <path d="M18.5 15.5c.3 2.1.9 2.7 3 3-2.1.3-2.7.9-3 3-.3-2.1-.9-2.7-3-3 2.1-.3 2.7-.9 3-3Z" />
    </svg>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <svg {...iconDefaults} {...props}>
      <circle cx="12" cy="8.2" r="3.2" />
      <path d="M5.5 20c.5-4.2 2.7-6.3 6.5-6.3s6 2.1 6.5 6.3" />
    </svg>
  );
}

export function LogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      focusable="false"
      viewBox="0 0 42 42"
      {...props}
    >
      <path
        d="M7 20.5h28c-.7 9.1-6.6 14.5-14 14.5S7.7 29.6 7 20.5Z"
        fill="currentColor"
      />
      <path
        d="M12 17.3c2.7-1.9 3.9-5.1 3.4-9.3 4.9 1.7 7.3 4.7 7.2 9.3H12Z"
        fill="currentColor"
        opacity=".64"
      />
      <path
        d="M22.5 17.3c.2-5.7 3.3-9.2 8.9-10.6-.2 5.4-3.2 9-8.9 10.6Z"
        fill="currentColor"
      />
      <path
        d="M10.5 20.5h21"
        stroke="white"
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
}
