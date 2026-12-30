CREATE INDEX "Photo_url_idx" ON "Photo" USING HASH ("url");
CREATE INDEX "Photo_thumbUrl_idx" ON "Photo" USING HASH ("thumbUrl");
CREATE INDEX "FoodItem_imageUrl_idx" ON "FoodItem" USING HASH ("imageUrl");
CREATE INDEX "Feedback_screenshotUrl_idx" ON "Feedback" USING HASH ("screenshotUrl");
