import type { ReactNode } from "react";

type PanelCardProps = {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  titleClassName?: string;
  ariaLive?: "off" | "polite" | "assertive";
};

export function PanelCard({
  title,
  description,
  action,
  children,
  className = "workspace-panel rounded-lg p-4",
  titleClassName = "text-lg font-semibold",
  ariaLive,
}: PanelCardProps) {
  return (
    <section aria-live={ariaLive} className={className}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={titleClassName}>{title}</h2>
          {description && <p className="workspace-muted mt-1 text-xs">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
