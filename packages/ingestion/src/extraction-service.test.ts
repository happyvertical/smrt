import { SmrtObject, smrt } from '@happyvertical/smrt-core';
import { backgroundEligible } from '@happyvertical/smrt-jobs';
import { extractionServiceSuite } from './test-support/extraction-service.js';

@smrt({ api: false, cli: false, mcp: false })
class ExtractionFixtureWorker extends SmrtObject {
  @backgroundEligible()
  async process(): Promise<void> {}
}
extractionServiceSuite('sqlite', 'ExtractionFixtureWorker');
