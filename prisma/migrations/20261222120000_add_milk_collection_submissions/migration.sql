-- CreateTable
CREATE TABLE "milk_collection_submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "village_id" UUID NOT NULL,
    "collection_date" DATE NOT NULL,
    "delivery_session" "DeliverySession" NOT NULL,
    "submitted_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "milk_collection_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_milk_collection_submission_date" ON "milk_collection_submissions"("collection_date");

-- CreateIndex
CREATE UNIQUE INDEX "uq_milk_collection_submission" ON "milk_collection_submissions"("village_id", "collection_date", "delivery_session");

-- AddForeignKey
ALTER TABLE "milk_collection_submissions" ADD CONSTRAINT "milk_collection_submissions_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milk_collection_submissions" ADD CONSTRAINT "milk_collection_submissions_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

