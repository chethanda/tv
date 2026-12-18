import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { generateImportTemplateBuffer } from '../src/modules/customer-imports/imports.excel';

async function main() {
  const samplesDir = path.resolve(__dirname, '../../samples');
  fs.mkdirSync(samplesDir, { recursive: true });

  const templateBuf = await generateImportTemplateBuffer();
  fs.writeFileSync(path.join(samplesDir, 'customer_import_template.xlsx'), templateBuf);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Customers');
  ws.columns = [
    { header: 'SL_No', key: 'SL_No', width: 10 },
    { header: 'USER_NAME', key: 'USER_NAME', width: 24 },
    { header: 'PH_NUMBER', key: 'PH_NUMBER', width: 16 },
    { header: 'VC_NUMBER_1', key: 'VC_NUMBER_1', width: 18 },
    { header: 'VC_NUMBER_2', key: 'VC_NUMBER_2', width: 18 },
    { header: 'NETWORK_ID', key: 'NETWORK_ID', width: 16 },
    { header: 'PACK_NAME', key: 'PACK_NAME', width: 22 },
    { header: 'LOCALITY', key: 'LOCALITY', width: 20 },
    { header: 'PRICE', key: 'PRICE', width: 12 },
  ];
  ws.getRow(1).font = { bold: true };

  const sampleRows = [
    { SL_No: '1', USER_NAME: 'ARUN KUMAR', PH_NUMBER: '9845100001', VC_NUMBER_1: 'VC90001', VC_NUMBER_2: 'VC90001', NETWORK_ID: 'NET201', PACK_NAME: 'KANNADA HD PACK', LOCALITY: 'ARCH_ROAD', PRICE: 350 },
    { SL_No: '2', USER_NAME: 'MEENA KUMARI', PH_NUMBER: '9845100001', VC_NUMBER_1: 'VC90002', VC_NUMBER_2: 'VC90003', NETWORK_ID: 'NET201', PACK_NAME: 'FAMILY BASE PACK', LOCALITY: 'ARCH_ROAD', PRICE: 250 },
    { SL_No: '3', USER_NAME: 'HARISH GOWDA', PH_NUMBER: '9845100003', VC_NUMBER_1: 'VC90004', VC_NUMBER_2: '', NETWORK_ID: 'NET202', PACK_NAME: 'SPORTS HD PACK', LOCALITY: 'RAJAJINAGAR', PRICE: 450 },
    { SL_No: '4', USER_NAME: 'DEEPAK NAIK', PH_NUMBER: '9845100004', VC_NUMBER_1: 'VC90005', VC_NUMBER_2: '', NETWORK_ID: 'NET203', PACK_NAME: 'KANNADA HD PACK', LOCALITY: 'VIJAYANAGAR', PRICE: 350 },
    { SL_No: '5', USER_NAME: 'SARITHA BHAT', PH_NUMBER: '9845100005', VC_NUMBER_1: 'VC90006', VC_NUMBER_2: '', NETWORK_ID: 'NET204', PACK_NAME: 'ULTRA HD PACK', LOCALITY: 'MALLESHWARAM', PRICE: 500 },
  ];
  sampleRows.forEach((r) => ws.addRow(r));

  const sampleBuf = await wb.xlsx.writeBuffer();
  fs.writeFileSync(path.join(samplesDir, 'sample_customers.xlsx'), Buffer.from(sampleBuf));

  console.log('Generated Excel template and sample dataset in:', samplesDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
