export const settings={
 enabled:process.env.IMPORT_ENABLED==='true', publish:process.env.IMPORT_PUBLISH==='true',
 concurrency:Math.max(1,Math.min(2,Number(process.env.CRAWLER_CONCURRENCY)||2)),
 maxPages:Number(process.env.CRAWLER_MAX_PAGES)||5000,maxListings:Number(process.env.CRAWLER_MAX_LISTINGS)||10000,
 maxSeconds:Number(process.env.CRAWLER_MAX_SECONDS)||1200,geocodeLimit:Number(process.env.GEOCODING_MAX_REQUESTS_PER_RUN)||50,
 photoMode:process.env.PHOTO_MODE||'remote',userAgent:'ImobiAiresSync/1.0 (+https://imobiaires.vercel.app)',
};
