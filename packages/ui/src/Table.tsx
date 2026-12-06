import type { ReactNode } from 'react';
import { useT } from './i18n.js';
import { StateView, type Status } from './StateView.js';
import { color, font, space, touchTargetMin, type } from './tokens.mjs';

export interface Column<Row> {
  key: string;
  header: string;
  align?: 'start' | 'end';
  render: (row: Row) => ReactNode;
}

export interface TableProps<Row> {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  onRowPress?: (row: Row) => void;
  status?: Status;
  onRetry?: () => void;
}

export function Table<Row>({
  columns,
  rows,
  rowKey,
  onRowPress,
  status = 'ready',
  onRetry,
}: TableProps<Row>) {
  const t = useT();
  const shown: Status =
    status === 'ready' && rows.length === 0 ? 'empty' : status;
  if (shown !== 'ready') return <StateView status={shown} onRetry={onRetry} />;
  return (
    <table
      style={{
        width: '100%',
        borderCollapse: 'collapse',
        fontFamily: font.text,
        fontSize: type.small.size,
        color: color.ink,
      }}
    >
      <caption
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
        }}
      >
        {t('table.caption', { count: rows.length })}
      </caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              style={{
                textAlign: column.align === 'end' ? 'right' : 'left',
                padding: `${space[3]}px ${space[4]}px`,
                color: color.muted,
                fontWeight: 700,
                borderBottom: `2px solid ${color.line}`,
              }}
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)} style={{ height: touchTargetMin }}>
            {columns.map((column, index) => (
              <td
                key={column.key}
                style={{
                  textAlign: column.align === 'end' ? 'right' : 'left',
                  padding: `${space[3]}px ${space[4]}px`,
                  borderBottom: `1px solid ${color.line}`,
                  fontWeight: index === 0 ? 700 : 400,
                }}
              >
                {index === 0 && onRowPress ? (
                  <button
                    type="button"
                    onClick={() => onRowPress(row)}
                    style={{
                      all: 'unset',
                      cursor: 'pointer',
                      color: color['blue-deep'],
                      minHeight: touchTargetMin,
                    }}
                  >
                    {column.render(row)}
                  </button>
                ) : (
                  column.render(row)
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
