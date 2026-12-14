import type { ReactNode } from "react";

interface FixedHeaderFooterTableProps {
  caption: string;
  header: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}

export default function FixedHeaderFooterTable({
  caption,
  header,
  children,
  footer,
}: FixedHeaderFooterTableProps) {
  return (
    <div className="checkpoint-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="checkpoint-table">
        <caption className="sr-only">{caption}</caption>
        <thead>{header}</thead>
        <tbody>{children}</tbody>
        <tfoot>{footer}</tfoot>
      </table>
    </div>
  );
}
