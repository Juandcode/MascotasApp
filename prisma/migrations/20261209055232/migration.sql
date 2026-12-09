/*
  Warnings:

  - Made the column `description` on table `pet_lost` required. This step will fail if there are existing NULL values in that column.
  - Added the required column `email` to the `user` table without a default value. This is not possible if the table is not empty.
  - Added the required column `last_name` to the `user` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "pet_lost" ALTER COLUMN "description" SET NOT NULL;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "email" TEXT NOT NULL,
ADD COLUMN     "last_name" TEXT NOT NULL;
