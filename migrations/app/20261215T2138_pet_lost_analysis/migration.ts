#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/c0664df93e830cb27a4f4a5defe302ed4f12a51aa0194cc7838c554eb6a89a75/contract';
import startContract from '../../snapshots/c0664df93e830cb27a4f4a5defe302ed4f12a51aa0194cc7838c554eb6a89a75/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ca78e02f63856fd5fb52672cf5819692ced97e98543394f8ccdc18105a748056/contract';
import endContract from '../../snapshots/ca78e02f63856fd5fb52672cf5819692ced97e98543394f8ccdc18105a748056/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'pet_lost_analysis',
        columns: [
          col('color', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('pet_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('race1', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('race2', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('race3', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pet_lost_analysis',
        index: 'pet_lost_analysis_pet_id_key',
        columns: ['pet_id'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pet_lost_analysis',
        foreignKey: {
          name: 'pet_lost_analysis_pet_id_fkey',
          columns: ['pet_id'],
          references: { schema: 'public', table: 'pet_lost', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
