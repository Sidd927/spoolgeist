/** Stroke icons (16-unit grid). Decorative unless given a title. */
import type { ReactNode } from "react";

function Svg({ children, title }: { children: ReactNode; title?: string | undefined }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
      role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {children}
    </svg>
  );
}

export const IconCheck = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" /><path d="M5 8.2l2 2 4-4.2" /></Svg>;
export const IconCross = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" /><path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" /></Svg>;
export const IconWarn = (p: { title?: string }) => <Svg {...p}><path d="M8 1.8l6.5 11.6H1.5z" /><path d="M8 6.2v3.3" /><circle cx="8" cy="11.4" r=".4" fill="currentColor" /></Svg>;
export const IconUnknown = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" strokeDasharray="2.4 1.8" /><path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.6c-.5.3-.8.6-.8 1.2" /><circle cx="8" cy="11.2" r=".4" fill="currentColor" /></Svg>;
export const IconSkip = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" strokeDasharray="2.4 1.8" /></Svg>;
export const IconDraft = (p: { title?: string }) => <Svg {...p}><path d="M3 13l1-3.5L10.5 3a1.4 1.4 0 0 1 2 2L6 11.5z" /><path d="M9.5 4l2 2" /></Svg>;
export const IconRevoked = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" /><path d="M3.5 12.5l9-9" /></Svg>;
export const IconActive = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" /><circle cx="8" cy="8" r="2.6" fill="currentColor" stroke="none" /></Svg>;
export const IconInfo = (p: { title?: string }) => <Svg {...p}><circle cx="8" cy="8" r="6.5" /><path d="M8 7.2v4" /><circle cx="8" cy="4.9" r=".4" fill="currentColor" /></Svg>;
export const IconBack = () => <Svg><path d="M10 3.5L5.5 8 10 12.5" /></Svg>;
export const IconPlus = () => <Svg><path d="M8 3v10M3 8h10" /></Svg>;
export const IconEdit = () => <Svg><path d="M3 13l1-3.5L10.5 3a1.4 1.4 0 0 1 2 2L6 11.5z" /></Svg>;
export const IconSun = () => <Svg><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" /></Svg>;
export const IconMoon = () => <Svg><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" /></Svg>;

/** The ghost: used ONLY where content is unexplained. */
export function Ghost({ title }: { title?: string }) {
  return (
    <svg className="ghost" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <path d="M3 14V7a5 5 0 0 1 10 0v7l-1.7-1.2L9.6 14 8 12.8 6.4 14l-1.7-1.2z" strokeLinejoin="round" />
      <path d="M6.6 6.4a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.8.6-.8 1.1" strokeLinecap="round" />
      <circle cx="8" cy="10.3" r=".5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function Mark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="2" width="18" height="20" rx="1.5" fill="#fdfdf9" stroke="var(--control)" strokeWidth="1.2" />
      <path d="M7 7h10M7 11h10M7 15h5" stroke="#1a211e" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M14.6 14.4a2.7 2.7 0 0 1 5.4 0V20.4l-.9-.6-.9.6-.9-.6-.9.6-.9-.6-.9.6z" fill="#fde8e5" stroke="#b42318" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}
