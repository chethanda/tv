import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { seedTestFixtures } from './test-seed';

async function buildExcelBuffer(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(headers);
  for (const r of rows) {
    ws.addRow(r);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

describe('Cable TV System — End-to-End PostgreSQL Integration Tests', () => {
  let superAdminToken = '';
  let superAdminRefresh = '';
  let admin1Token = '';
  let admin2Token = '';
  let worker1Token = '';
  let archRoadId = '';
  let vijayanagarId = '';
  let admin1Id = '';
  let admin2Id = '';
  let shivuCustomerId = '';
  let vijayanagarCustomerId = '';
  let recordedPaymentId = '';

  beforeAll(async () => {
    // Reset & re-seed database cleanly before integration suite
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        audit_logs,
        customer_import_rows,
        customer_import_batches,
        payment_reversals,
        worker_handovers,
        payments,
        customer_vc_numbers,
        customers,
        worker_localities,
        admin_localities,
        localities,
        areas,
        users
      CASCADE;
    `);
    await seedTestFixtures();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('1. Authenticates Super Admin, Admin 1, Admin 2, and Worker 1 via phone & password', async () => {
    const saRes = await request(app)
      .post('/api/auth/login')
      .send({ phone: '8618395091', password: 'ADmin@123' });
    expect(saRes.status).toBe(200);
    expect(saRes.body.data.accessToken).toBeTruthy();
    expect(saRes.body.data.user.role).toBe('SUPER_ADMIN');
    superAdminToken = saRes.body.data.accessToken;
    superAdminRefresh = saRes.body.data.refreshToken;

    const a1Res = await request(app)
      .post('/api/auth/login')
      .send({ phone: '9900000011', password: 'Admin@1234' });
    expect(a1Res.status).toBe(200);
    admin1Token = a1Res.body.data.accessToken;
    admin1Id = a1Res.body.data.user.id;
    expect(a1Res.body.data.user.localities.map((l: any) => l.name)).toEqual(
      expect.arrayContaining(['ARCH_ROAD', 'RAJAJINAGAR']),
    );

    const a2Res = await request(app)
      .post('/api/auth/login')
      .send({ phone: '9900000012', password: 'Admin@1234' });
    expect(a2Res.status).toBe(200);
    admin2Token = a2Res.body.data.accessToken;
    admin2Id = a2Res.body.data.user.id;

    const w1Res = await request(app)
      .post('/api/auth/login')
      .send({ phone: '9900000101', password: 'Worker@1234' });
    expect(w1Res.status).toBe(200);
    worker1Token = w1Res.body.data.accessToken;
    expect(w1Res.body.data.user.localities.map((l: any) => l.name)).toEqual(
      expect.arrayContaining(['ARCH_ROAD', 'RAJAJINAGAR']),
    );

    // Refresh token rotation test
    const refRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: superAdminRefresh });
    expect(refRes.status).toBe(200);
    expect(refRes.body.data.accessToken).toBeTruthy();
  });

  it('2. Enforces RBAC and Locality-based Authorization across roles', async () => {
    // Worker cannot access admins, localities creation, or Excel import
    const wAdminRes = await request(app)
      .get('/api/admins')
      .set('Authorization', `Bearer ${worker1Token}`);
    expect(wAdminRes.status).toBe(403);

    const wCreateWorker = await request(app)
      .post('/api/workers')
      .set('Authorization', `Bearer ${worker1Token}`)
      .send({ name: 'Bad', email: 'bad@cabletv.com', phone: '9000000009', password: 'Password@123' });
    expect(wCreateWorker.status).toBe(403);

    // Admin 1 sees only ARCH_ROAD & RAJAJINAGAR customers
    const a1Cust = await request(app)
      .get('/api/customers')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(a1Cust.status).toBe(200);
    const a1Locs = a1Cust.body.data.map((c: any) => c.locality.name);
    expect(a1Locs).not.toContain('VIJAYANAGAR');
    shivuCustomerId = a1Cust.body.data.find((c: any) => c.userName === 'SHIVU').id;

    // Super Admin fetches all customers to grab a VIJAYANAGAR customer ID
    const saCust = await request(app)
      .get('/api/customers')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(saCust.status).toBe(200);
    const vCust = saCust.body.data.find((c: any) => c.locality.name === 'VIJAYANAGAR');
    vijayanagarCustomerId = vCust.id;
    vijayanagarId = vCust.localityId;
    archRoadId = a1Cust.body.data.find((c: any) => c.locality.name === 'ARCH_ROAD').localityId;

    // Admin 1 cannot view or edit Admin 2's VIJAYANAGAR customer
    const crossRead = await request(app)
      .get(`/api/customers/${vijayanagarCustomerId}`)
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(crossRead.status).toBe(403);

    const crossEdit = await request(app)
      .put(`/api/customers/${vijayanagarCustomerId}`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ price: 999 });
    expect(crossEdit.status).toBe(403);

    // Worker 1 cannot edit even an accessible customer
    const workerEdit = await request(app)
      .put(`/api/customers/${shivuCustomerId}`)
      .set('Authorization', `Bearer ${worker1Token}`)
      .send({ price: 400 });
    expect(workerEdit.status).toBe(403);

    // Worker 1 cannot create a customer
    const workerCreate = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${worker1Token}`)
      .send({ userName: 'WORKER TRY', phNumber: '9999900001', localityId: archRoadId, price: 300 });
    expect(workerCreate.status).toBe(403);

    // Admin 1 cannot create a customer in Admin 2's locality (VIJAYANAGAR)
    const crossCreate = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ userName: 'CROSS ADMIN TRY', phNumber: '9999900002', localityId: vijayanagarId, price: 300 });
    expect(crossCreate.status).toBe(403);

    // Admin 1 CAN create a customer in their own assigned locality (ARCH_ROAD)
    const adminCreate = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        userName: 'ADMIN ADDED CUSTOMER',
        phNumber: '9845077777',
        vcNumber1: 'ADMVC777',
        localityId: archRoadId,
        price: 350,
      });
    expect(adminCreate.status).toBe(201);
  });

  it('3. Prevents assigning same locality to two admins unless explicitly enabled', async () => {
    const conflictRes = await request(app)
      .put(`/api/admins/${admin2Id}/localities`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ localityIds: [archRoadId, vijayanagarId], allowSharedLocalities: false });
    expect(conflictRes.status).toBe(409);

    // Normalize locality duplicate check
    const dupLoc = await request(app)
      .post('/api/localities')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: '  arch_road ' });
    expect(dupLoc.status).toBe(409);
  });

  it('4. Enforces global VC uniqueness across VC_NUMBER_1 & VC_NUMBER_2 while allowing duplicates of phone/network/same-customer VC', async () => {
    // Customer with identical VC_NUMBER_1 and VC_NUMBER_2 -> ALLOWED
    const sameVcCust = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        userName: 'IDENTICAL VC USER',
        phNumber: '9845011111', // duplicate phone allowed
        vcNumber1: 'T88888',
        vcNumber2: 'T88888',
        networkId: 'NET101', // duplicate network ID allowed
        packName: 'KANNADA HD PACK',
        localityId: archRoadId,
        price: 350,
      });
    expect(sameVcCust.status).toBe(201);

    // Verify customer_vc_numbers has only 1 entry for T88888
    const vcRows = await prisma.customerVcNumber.findMany({
      where: { customerId: sameVcCust.body.data.id },
    });
    expect(vcRows).toHaveLength(1);
    expect(vcRows[0].vcNumber).toBe('T88888');

    // Another customer trying T88888 in VC_NUMBER_2 -> REJECTED 409
    const conflictVc2 = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        userName: 'CONFLICT USER',
        phNumber: '9845099999',
        vcNumber1: 'T88889',
        vcNumber2: 'T88888',
        localityId: archRoadId,
        price: 300,
      });
    expect(conflictVc2.status).toBe(409);
  });

  it('5. Edits customer with VC validation and records field-level audit history', async () => {
    // Admin 1 cannot steal T88888 when editing SHIVU
    const vcConflictEdit = await request(app)
      .put(`/api/customers/${shivuCustomerId}`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ vcNumber2: 'T88888' });
    expect(vcConflictEdit.status).toBe(409);

    // Admin 1 successfully updates SHIVU's price and packName while keeping SHIVU's own T12345
    const validEdit = await request(app)
      .put(`/api/customers/${shivuCustomerId}`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ price: 400, packName: 'SUPER HD PACK', vcNumber1: 'T12345', vcNumber2: 'T12345' });
    expect(validEdit.status).toBe(200);
    expect(validEdit.body.data.price).toBe(400);

    // Check audit history
    const auditRes = await request(app)
      .get(`/api/customers/${shivuCustomerId}/audit-history`)
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(1);
    const latest = auditRes.body.data[0];
    expect(latest.oldValues.price).toBe(350);
    expect(latest.newValues.price).toBe(400);
    expect(latest.actorId).toBe(admin1Id);
  });

  it('6. Excel Mode A (Append): blocks invalid/duplicate rows with downloadable error report and imports valid files with header-name mapping', async () => {
    // Bad Excel: shuffled columns, missing USER_NAME, negative PRICE, duplicate VC in file, duplicate VC in DB (T12345)
    const badBuf = await buildExcelBuffer(
      ['PRICE', 'LOCALITY', 'VC_NUMBER_1', 'VC_NUMBER_2', 'USER_NAME', 'PH_NUMBER'],
      [
        [300, 'ARCH_ROAD', 'T12345', '', 'DUP DB CUSTOMER', '9999911111'], // DB conflict
        [-50, 'ARCH_ROAD', 'NEWVC1', '', '', '9999922222'], // Missing name + invalid price
        [200, 'ARCH_ROAD', 'NEWVC1', '', 'DUP IN FILE', '9999933333'], // Duplicate within file
      ],
    );

    const badPreview = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('mode', 'APPEND')
      .attach('file', badBuf, 'bad_append.xlsx');

    expect(badPreview.status).toBe(200);
    expect(badPreview.body.data.canConfirm).toBe(false);
    expect(badPreview.body.data.counts.invalidRows).toBe(3);
    expect(badPreview.body.data.errors.length).toBeGreaterThanOrEqual(4);

    // Attempting to confirm a batch with errors must be blocked
    const blockedConfirm = await request(app)
      .post(`/api/customer-imports/${badPreview.body.data.batchId}/confirm`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(blockedConfirm.status).toBe(409);

    // Download Excel error report
    const errReport = await request(app)
      .get(`/api/customer-imports/${badPreview.body.data.batchId}/error-report`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(errReport.status).toBe(200);
    expect(errReport.headers['content-type']).toContain('spreadsheetml.sheet');

    // Valid Excel with shuffled column order + new locality
    const goodBuf = await buildExcelBuffer(
      ['PRICE', 'USER_NAME', 'LOCALITY', 'VC_NUMBER_2', 'VC_NUMBER_1', 'PH_NUMBER', 'SL_No'],
      [
        [380, 'IMPORTED USER 1', 'JPNAGAR', 'IMPVC1', 'IMPVC1', '9880011111', '101'],
        [420, 'IMPORTED USER 2', 'ARCH_ROAD', '', '', '9880022222', '102'], // empty VC allowed
      ],
    );

    const goodPreview = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('mode', 'APPEND')
      .field('targetAdminId', admin2Id)
      .attach('file', goodBuf, 'good_append.xlsx');

    expect(goodPreview.status).toBe(200);
    expect(goodPreview.body.data.canConfirm).toBe(true);
    expect(goodPreview.body.data.targetAdmin.id).toBe(admin2Id);
    expect(goodPreview.body.data.newLocalities).toContain('JPNAGAR');

    const confirmRes = await request(app)
      .post(`/api/customer-imports/${goodPreview.body.data.batchId}/confirm`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.insertedCount).toBe(2);

    // Admin 2 automatically inherits the newly imported locality JPNAGAR without manual assignment
    const a2LocsRes = await request(app)
      .get('/api/localities')
      .set('Authorization', `Bearer ${admin2Token}`);
    expect(a2LocsRes.status).toBe(200);
    expect(a2LocsRes.body.data.map((l: any) => l.name)).toContain('JPNAGAR');

    // Worker cannot upload Excel
    const workerUpload = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${worker1Token}`)
      .field('mode', 'APPEND')
      .attach('file', goodBuf, 'worker_blocked.xlsx');
    expect(workerUpload.status).toBe(403);

    // Admin 1 cannot upload Excel on behalf of Admin 2
    const crossAdminUpload = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${admin1Token}`)
      .field('mode', 'APPEND')
      .field('targetAdminId', admin2Id)
      .attach('file', goodBuf, 'cross_admin.xlsx');
    expect(crossAdminUpload.status).toBe(403);

    // Admin 1 CAN upload & confirm their own Excel file
    const adminOwnBuf = await buildExcelBuffer(
      ['USER_NAME', 'PH_NUMBER', 'VC_NUMBER_1', 'LOCALITY', 'PRICE'],
      [['ADMIN1 EXCEL CUST', '9845088888', 'A1EXC1', 'ARCH_ROAD', 300]],
    );
    const a1Preview = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${admin1Token}`)
      .field('mode', 'APPEND')
      .attach('file', adminOwnBuf, 'admin1_own.xlsx');
    expect(a1Preview.status).toBe(200);
    expect(a1Preview.body.data.targetAdmin.id).toBe(admin1Id);

    const a1Confirm = await request(app)
      .post(`/api/customer-imports/${a1Preview.body.data.batchId}/confirm`)
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(a1Confirm.status).toBe(200);
    expect(a1Confirm.body.data.insertedCount).toBe(1);
  });

  it('7. Excel Mode B (Replace): preserves payments on matched customers, supports empty-VC fallback match, and soft-archives removed customers', async () => {
    // Replace ARCH_ROAD keeping SHIVU (matched by VC T12345) and IMPORTED USER 2 (matched by name+phone+locality), while archiving others in ARCH_ROAD
    const replaceBuf = await buildExcelBuffer(
      ['USER_NAME', 'PH_NUMBER', 'VC_NUMBER_1', 'VC_NUMBER_2', 'LOCALITY', 'PRICE'],
      [
        ['SHIVU', '9845011111', 'T12345', 'T12345', 'ARCH_ROAD', 410],
        ['IMPORTED USER 2', '9880022222', '', '', 'ARCH_ROAD', 430],
        ['BRAND NEW ARCH', '9880033333', 'ARCHNEW1', '', 'ARCH_ROAD', 300],
      ],
    );

    const repPreview = await request(app)
      .post('/api/customer-imports/preview')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .field('mode', 'REPLACE')
      .field('scopeType', 'LOCALITY')
      .field('scopeLocalityId', archRoadId)
      .attach('file', replaceBuf, 'replace_arch.xlsx');

    expect(repPreview.status).toBe(200);
    expect(repPreview.body.data.canConfirm).toBe(true);
    expect(repPreview.body.data.counts.toUpdate).toBe(2);
    expect(repPreview.body.data.counts.toInsert).toBe(1);
    expect(repPreview.body.data.counts.toArchive).toBeGreaterThanOrEqual(2); // LAKSHMI DEVI & IDENTICAL VC USER

    const repConfirm = await request(app)
      .post(`/api/customer-imports/${repPreview.body.data.batchId}/confirm`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(repConfirm.status).toBe(200);

    // SHIVU's previous payment history is still preserved!
    const shivuDetail = await request(app)
      .get(`/api/customers/${shivuCustomerId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(shivuDetail.status).toBe(200);
    expect(shivuDetail.body.data.price).toBe(410);
    expect(shivuDetail.body.data.recentPayments.length).toBeGreaterThanOrEqual(1);
  });

  it('8. Records partial payments, prevents concurrent duplicate submissions, and enforces Super Admin-only payment reversal', async () => {
    const idempKey = `test-pay-${Date.now()}`;

    // Concurrent duplicate submission test with same idempotencyKey
    const [p1, p2] = await Promise.all([
      request(app)
        .post('/api/payments')
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({
          customerId: shivuCustomerId,
          amount: 30,
          paymentMode: 'UPI',
          referenceId: 'UPI123456',
          idempotencyKey: idempKey,
        }),
      request(app)
        .post('/api/payments')
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({
          customerId: shivuCustomerId,
          amount: 30,
          paymentMode: 'UPI',
          referenceId: 'UPI123456',
          idempotencyKey: idempKey,
        }),
    ]);

    const statuses = [p1.status, p2.status].sort();
    expect(statuses).toEqual([201, 409]);
    recordedPaymentId = p1.status === 201 ? p1.body.data.id : p2.body.data.id;

    // Worker and cross-Admin cannot reverse payments
    const workerRev = await request(app)
      .post(`/api/payments/${recordedPaymentId}/reverse`)
      .set('Authorization', `Bearer ${worker1Token}`)
      .send({ reason: 'Unauthorized test' });
    expect(workerRev.status).toBe(403);

    const crossAdminRev = await request(app)
      .post(`/api/payments/${recordedPaymentId}/reverse`)
      .set('Authorization', `Bearer ${admin2Token}`)
      .send({ reason: 'Cross-admin should not reverse' });
    expect(crossAdminRev.status).toBe(403);

    // Super Admin can reverse with mandatory reason
    const saRev = await request(app)
      .post(`/api/payments/${recordedPaymentId}/reverse`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ reason: 'Entered duplicate test payment' });
    expect(saRev.status).toBe(200);
    expect(saRev.body.data.isReversed).toBe(true);

    // Optional receipt photo upload on payment collection + secure photo retrieval
    const fakePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
    const photoPay = await request(app)
      .post('/api/payments')
      .set('Authorization', `Bearer ${worker1Token}`)
      .field('customerId', shivuCustomerId)
      .field('amount', '25')
      .field('paymentMode', 'CASH')
      .field('idempotencyKey', `photo-pay-${Date.now()}`)
      .attach('photo', fakePng, 'receipt.png');
    expect(photoPay.status).toBe(201);
    expect(photoPay.body.data.receiptPhotoPath).toBeTruthy();

    const photoFetch = await request(app)
      .get(`/api/payments/${photoPay.body.data.id}/photo`)
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(photoFetch.status).toBe(200);

    // Admin 2 cannot view Admin 1's receipt photo
    const crossPhotoFetch = await request(app)
      .get(`/api/payments/${photoPay.body.data.id}/photo`)
      .set('Authorization', `Bearer ${admin2Token}`);
    expect(crossPhotoFetch.status).toBe(403);

    // Admin 1 can reverse their own / worker's payment when customer has not paid
    const admin1Rev = await request(app)
      .post(`/api/payments/${photoPay.body.data.id}/reverse`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ reason: 'Customer has not actually paid' });
    expect(admin1Rev.status).toBe(200);
    expect(admin1Rev.body.data.isReversed).toBe(true);

    const doubleRev = await request(app)
      .post(`/api/payments/${photoPay.body.data.id}/reverse`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ reason: 'Duplicate reverse attempt' });
    expect(doubleRev.status).toBe(400);
  });

  it('9. Serves role-scoped Dashboards, Reports, Excel/CSV Exports, and Audit Logs', async () => {
    const [saDash, a1Dash, w1Dash] = await Promise.all([
      request(app).get('/api/dashboard').set('Authorization', `Bearer ${superAdminToken}`),
      request(app).get('/api/dashboard').set('Authorization', `Bearer ${admin1Token}`),
      request(app).get('/api/dashboard').set('Authorization', `Bearer ${worker1Token}`),
    ]);
    expect(saDash.status).toBe(200);
    expect(saDash.body.data.summary.totalAdmins).toBeGreaterThanOrEqual(2);
    expect(a1Dash.status).toBe(200);
    expect(a1Dash.body.data.workerWisePerformance.length).toBeGreaterThanOrEqual(1);
    expect(w1Dash.status).toBe(200);
    expect(w1Dash.body.data.summary.assignedCustomerCount).toBeGreaterThan(0);

    // Report summary & Excel/CSV export
    const rep = await request(app)
      .get('/api/reports/summary?reportType=locality')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(rep.status).toBe(200);

    const xlsxExport = await request(app)
      .get('/api/reports/export?reportType=outstanding&format=xlsx')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(xlsxExport.status).toBe(200);
    expect(xlsxExport.headers['content-type']).toContain('spreadsheetml.sheet');

    const csvExport = await request(app)
      .get('/api/reports/export?reportType=daily&format=csv')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.headers['content-type']).toContain('text/csv');

    // Audit logs accessible to Super Admin
    const auditLogs = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(auditLogs.status).toBe(200);
    expect(auditLogs.body.data.length).toBeGreaterThan(0);
  });

  it('10. Uploads, retrieves with byte streaming + RBAC, and cleans up Admin UPI QR images', async () => {
    const fakePng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64',
    );
    const uploadRes = await request(app)
      .put('/api/auth/upi-settings')
      .set('Authorization', `Bearer ${admin1Token}`)
      .field('upiId', 'admin1@okaxis')
      .attach('qrImage', fakePng, 'upi-qr.png');
    expect(uploadRes.status).toBe(200);
    expect(uploadRes.body.data.hasUpiQr).toBe(true);

    // Parent Admin and Worker can stream raw QR bytes; cross-admin is forbidden
    const workerFetch = await request(app)
      .get(`/api/auth/upi-qr/${admin1Id}`)
      .set('Authorization', `Bearer ${worker1Token}`);
    expect(workerFetch.status).toBe(200);
    expect(workerFetch.headers['content-type']).toContain('image/png');

    const crossFetch = await request(app)
      .get(`/api/auth/upi-qr/${admin1Id}`)
      .set('Authorization', `Bearer ${admin2Token}`);
    expect(crossFetch.status).toBe(403);

    // Cleanup test QR so uploads/upi-qr stays untouched
    const removeRes = await request(app)
      .put('/api/auth/upi-settings')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ removeQr: true });
    expect(removeRes.status).toBe(200);
    expect(removeRes.body.data.hasUpiQr).toBe(false);
  });
});
