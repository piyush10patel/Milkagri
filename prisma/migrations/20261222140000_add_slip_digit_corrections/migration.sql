-- CreateTable
CREATE TABLE "slip_digit_corrections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "village_id" UUID NOT NULL,
    "ai_read" VARCHAR(20) NOT NULL,
    "corrected" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "slip_digit_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_slip_digit_corrections_village_created" ON "slip_digit_corrections"("village_id", "created_at");

-- AddForeignKey
ALTER TABLE "slip_digit_corrections" ADD CONSTRAINT "slip_digit_corrections_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

