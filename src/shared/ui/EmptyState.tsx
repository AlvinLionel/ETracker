import type { ReactNode } from "react";

type EmptyStateProps = {
  children: ReactNode;
  className?: string;
};

export function EmptyState({ children, className = "" }: EmptyStateProps) {
  return <p className={`workspace-muted text-sm ${className}`}>{children}</p>;
}
