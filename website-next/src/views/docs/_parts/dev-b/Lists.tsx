/**
 * dev-b 组内共享的小型排版辅助（只输出语义化 HTML，样式由 .doc-prose 负责）。
 */
import type { ReactNode } from 'react';

export type ItemGroupData = {
  title: string;
  source?: string;
  items: readonly ReactNode[];
};

/** 无序列表 */
export function BulletList({ items }: { items: readonly ReactNode[] }) {
  return (
    <ul>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** 有序列表 */
export function NumberedList({ items }: { items: readonly ReactNode[] }) {
  return (
    <ol>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ol>
  );
}

/** 三级标题 + 可选源码路径 + 列表（替代旧版「卡片 + 列表」） */
export function ItemGroup({ group, ordered = false }: { group: ItemGroupData; ordered?: boolean }) {
  return (
    <>
      <h3>{group.title}</h3>
      {group.source ? (
        <p>
          <code>{group.source}</code>
        </p>
      ) : null}
      {ordered ? <NumberedList items={group.items} /> : <BulletList items={group.items} />}
    </>
  );
}

/** 两列表格（名称 / 说明），名称以 code 呈现 */
export function PairTable({
  head,
  rows,
  codeFirst = true,
}: {
  head: readonly [string, string];
  rows: ReadonlyArray<readonly [ReactNode, ReactNode]>;
  codeFirst?: boolean;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>{head[0]}</th>
          <th>{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([a, b], i) => (
          <tr key={i}>
            <td>{codeFirst && typeof a === 'string' ? <code>{a}</code> : a}</td>
            <td>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
