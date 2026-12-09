-- Closest value a frame's tiles can reach; null until computed
ALTER TABLE "Frame" ADD COLUMN "closestPossible" INTEGER;
