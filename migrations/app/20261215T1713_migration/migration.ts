#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/8b7c1311a0d001d7c097bf1defa24557c9ee58a1cd9525ac5591d176917cfedf/contract';
import startContract from '../../snapshots/8b7c1311a0d001d7c097bf1defa24557c9ee58a1cd9525ac5591d176917cfedf/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/9ea2f39a3b0d46a859345e6d4f4b69ba9020c8ae74df9d00b141d5f30df69f02/contract';
import endContract from '../../snapshots/9ea2f39a3b0d46a859345e6d4f4b69ba9020c8ae74df9d00b141d5f30df69f02/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'pet_lost',
        column: 'ubication',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
