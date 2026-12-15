#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/47f390d61a058c4cfd95ca00232893ba9623ac778c5402367a4efd11c745239c/contract';
import startContract from '../../snapshots/47f390d61a058c4cfd95ca00232893ba9623ac778c5402367a4efd11c745239c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8b7c1311a0d001d7c097bf1defa24557c9ee58a1cd9525ac5591d176917cfedf/contract';
import endContract from '../../snapshots/8b7c1311a0d001d7c097bf1defa24557c9ee58a1cd9525ac5591d176917cfedf/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'PetLostCreationStatus',
        members: ['PENDING_CREATION', 'FINISH'],
      }),
      this.addColumn({
        schema: 'public',
        table: 'pet_lost',
        column: col('statusCreation', '"PetLostCreationStatus"', {
          notNull: true,
          default: lit('PENDING_CREATION'),
          codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'PetLostCreationStatus' } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
