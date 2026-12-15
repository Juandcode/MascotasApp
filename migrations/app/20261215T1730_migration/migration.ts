#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/9ea2f39a3b0d46a859345e6d4f4b69ba9020c8ae74df9d00b141d5f30df69f02/contract';
import startContract from '../../snapshots/9ea2f39a3b0d46a859345e6d4f4b69ba9020c8ae74df9d00b141d5f30df69f02/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c0664df93e830cb27a4f4a5defe302ed4f12a51aa0194cc7838c554eb6a89a75/contract';
import endContract from '../../snapshots/c0664df93e830cb27a4f4a5defe302ed4f12a51aa0194cc7838c554eb6a89a75/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'public', table: 'pet_lost', column: 'ubication' }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'pet_lost',
        column: 'latitude',
        type: 'float8',
        temporaryDefault: sql`0`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'pet_lost',
        column: 'longitude',
        type: 'float8',
        temporaryDefault: sql`0`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
