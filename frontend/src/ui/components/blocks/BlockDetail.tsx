// A block's details in its popup's block section: its outcome, and for a practice's session, its goal and how often.

import type { Sql } from '../../../core/db';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import { useQuery } from '../../app/store';
import { AnswerBadge } from '../ds/AnswerBadge';
import type { Answer } from '../ds/AnswerBadge';
import { blockState } from '../ds/Block';
import { describeBlock, OUTCOME_WORD } from './describe';
import type { BlockRecords } from './describe';

/** A practice's own record and its goal's, which name its block. */
async function loadPractice(sql: Sql, id: string): Promise<BlockRecords> {
  const practice = await getRecord(sql, 'practice', id);
  const objective = practice?.objective_id ? await getRecord(sql, 'objective', practice.objective_id) : undefined;
  return { practice, objective };
}

/** A task's place isn't said here: Belongs to, in the same popup, is the one place that names it. */
export function BlockDetailBody(props: { block: BlockRow }) {
  const { block } = props;
  const records = useQuery((sql) => (block.practice_id ? loadPractice(sql, block.practice_id) : Promise.resolve(null)), [block.practice_id]).data;
  const info = records && describeBlock(block, records);
  if (!block.result && !info?.path) return null;
  return (
    <div className="stack8 small">
      {block.result && (
        <div className="row">
          <AnswerBadge answer={blockState({ result: block.result, ended: true }) as Answer} />
          {OUTCOME_WORD[block.result]}
        </div>
      )}
      {info?.path && (
        <div>
          <span className="quiet">{info.word}: </span>
          {info.path}
        </div>
      )}
    </div>
  );
}
