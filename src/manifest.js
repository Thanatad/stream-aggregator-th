/**
 * Build the Stremio addon manifest with 5 Home catalogs and 2 dedicated Search catalogs.
 */
export function buildManifest() {
  return {
    id: 'org.streamaggregator.th',
    version: '0.1.0',
    name: 'Stream Aggregator TH',
    description: 'Aggregated Thai movie and series streams from wow-drama, doonungonline, and goseries4k',
    resources: ['catalog', 'meta', 'stream'],
    types: ['movie', 'series'],
    idPrefixes: ['sat:'],
    catalogs: [
      {
        type: 'movie',
        id: 'sat-movies-latest',
        name: 'หนังอัปเดตล่าสุด',
        extra: [{ name: 'skip' }]
      },
      {
        type: 'series',
        id: 'sat-series-cn',
        name: 'ซีรีส์จีน',
        extra: [{ name: 'skip' }]
      },
      {
        type: 'series',
        id: 'sat-series-kr',
        name: 'ซีรีส์เกาหลี',
        extra: [{ name: 'skip' }]
      },
      {
        type: 'series',
        id: 'sat-series-jp',
        name: 'ซีรีส์ญี่ปุ่น',
        extra: [{ name: 'skip' }]
      },
      {
        type: 'series',
        id: 'sat-series-th',
        name: 'ซีรีส์ไทย',
        extra: [{ name: 'skip' }]
      },
      {
        type: 'movie',
        id: 'sat-movies-search',
        name: 'ค้นหาหนัง (TH)',
        extra: [{ name: 'search', isRequired: true }]
      },
      {
        type: 'series',
        id: 'sat-series-search',
        name: 'ค้นหาซีรีส์ (TH)',
        extra: [{ name: 'search', isRequired: true }]
      }
    ]
  };
}
