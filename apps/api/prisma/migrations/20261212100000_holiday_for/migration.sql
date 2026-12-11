-- AlterTable
ALTER TABLE "working_days" ADD COLUMN     "holidayFor" TEXT[] DEFAULT ARRAY[]::TEXT[];

