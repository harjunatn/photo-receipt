import { describe, expect, it } from 'vitest';
import { FORBIDDEN, READ_ONLY, type OwnerApi } from '../src/dashboard/api';
import { createDemo } from '../src/dashboard/demo';
import { groupHandoverText } from '../src/lib/cloud/shared';

const BUDI = { id: 'demo-budi', name: 'Booth Budi' };
const PUSAT = { id: 'demo-pusat', name: 'Foto Senja' };

describe('admin grup', () => {
  it('has a list of the franchises picked for it, without what only the platform owner keeps', async () => {
    const demo = createDemo();
    expect(demo.groupAccount).toMatchObject({ superadmin: false, finance: false, group: true, franchise: null });
    const list = await demo.group.listFranchises();
    expect(list.franchises.map((row) => row.name)).toEqual(['Booth Budi', 'Citra Photo']);
    for (const row of list.franchises) {
      expect(row).toMatchObject({ devices: expect.any(Number), sessions_30d: expect.any(Number), revenue_30d: expect.any(Number) });
      for (const kept of ['note', 'members', 'wallet_available', 'ai_enabled']) expect(row, kept).not.toHaveProperty(kept);
    }
  });

  it('sees a franchise it watches as its admin does, except what pairs a tablet', async () => {
    const demo = createDemo();
    const owner = demo.apiFor(BUDI);
    const watching = demo.apiFor(BUDI, true);
    expect(watching).toMatchObject({ readOnly: true, superadmin: false, email: demo.groupAccount.email });
    expect(owner.readOnly).toBe(false);

    expect((await watching.status()).name).toBe('Booth Budi');
    expect(await watching.walletSummary()).toEqual(await owner.walletSummary());
    expect((await watching.listVouchers({ status: 'all', search: '' }, 0, 5)).total).toBe((await owner.listVouchers({ status: 'all', search: '' }, 0, 5)).total);
    const month = { from: new Date(Date.now() - 30 * 86_400_000), to: new Date(), method: '' as const, deviceId: '' };
    const sessions = await watching.listTransactions(month, 0, 5);
    expect(sessions.total).toBeGreaterThan(0);
    expect(sessions.total).toBe((await owner.listTransactions(month, 0, 5)).total);

    const devices = await watching.listDevices();
    expect(devices.map((device) => device.name)).toEqual((await owner.listDevices()).map((device) => device.name));
    for (const device of devices) expect(device).toMatchObject({ code: '', pin: '', pin_fails: 0 });
    expect((await owner.listDevices())[0].code).not.toBe('');
  });

  it('cannot change anything there: every such call refuses before it is sent', async () => {
    const demo = createDemo();
    const owner = demo.apiFor(BUDI);
    const watching = demo.apiFor(BUDI, true);
    const before = { devices: await owner.listDevices(), outlet: await owner.getOutlet(), wallet: await owner.walletSummary(), vouchers: (await owner.listVouchers({ status: 'all', search: '' }, 0, 1)).total };
    const device = before.devices[0];

    const changes: [string, (api: OwnerApi) => Promise<unknown>][] = [
      ['saveOutlet', (api) => api.saveOutlet({} as never)],
      ['createDevice', (api) => api.createDevice('Tablet titipan')],
      ['updateDevice', (api) => api.updateDevice(device.id, { name: 'Punyaku' })],
      ['deleteDevice', (api) => api.deleteDevice(device.id)],
      ['createVouchers', (api) => api.createVouchers([{ code: 'FOTO-GRUP1', label: null, expires_at: null }])],
      ['deleteVoucher', (api) => api.deleteVoucher('FOTO-GRUP1')],
      ['saveFrame', (api) => api.saveFrame({} as never)],
      ['deleteFrame', (api) => api.deleteFrame('contoh-merah')],
      ['walletChoose', (api) => api.walletChoose(false)],
      ['walletSaveBank', (api) => api.walletSaveBank({ bank: 'BCA', account_no: '9999999999', holder: 'Bukan Budi' })],
      ['walletRequest', (api) => api.walletRequest(10_000)],
      ['dokuSave', (api) => api.dokuSave({} as never)],
      ['dokuClear', (api) => api.dokuClear()],
      ['dokuTest', (api) => api.dokuTest()],
    ];
    for (const [name, change] of changes) await expect(change(watching), name).rejects.toThrow(READ_ONLY);

    expect(await owner.listDevices()).toEqual(before.devices);
    expect(await owner.getOutlet()).toEqual(before.outlet);
    expect(await owner.walletSummary()).toEqual(before.wallet);
    expect((await owner.listVouchers({ status: 'all', search: '' }, 0, 1)).total).toBe(before.vouchers);
  });

  it('gets nothing of a franchise that was not picked for it', async () => {
    const demo = createDemo();
    await expect(demo.apiFor(PUSAT, true).status()).rejects.toThrow(FORBIDDEN);
    // The platform owner picks it, and takes another away.
    const [group] = await demo.admin.listGroups();
    await demo.admin.setGroupFranchises(group.user_id, ['demo-pusat', 'demo-budi', 'tidak-ada']);
    expect((await demo.admin.listGroups())[0].franchises).toEqual(['demo-pusat', 'demo-budi']);
    expect((await demo.apiFor(PUSAT, true).status()).name).toBe('Foto Senja');
    await expect(demo.apiFor({ id: 'demo-citra', name: 'Citra Photo' }, true).status()).rejects.toThrow(FORBIDDEN);
    expect((await demo.group.listFranchises()).franchises.map((row) => row.name)).toEqual(['Booth Budi', 'Foto Senja']);
  });

  it('is an account the platform owner makes, re-keys and removes, one role per email', async () => {
    const demo = createDemo();
    expect((await demo.admin.listGroups()).map((user) => user.email)).toEqual([demo.groupAccount.email]);

    const id = await demo.admin.addGroup('rudi@contoh.id', 'sementara-123');
    const rudi = (await demo.admin.listGroups()).find((user) => user.user_id === id)!;
    expect(rudi).toMatchObject({ email: 'rudi@contoh.id', must_change_password: true, last_sign_in_at: null, franchises: [] });
    // An email that already is an admin grup, finance staff or a franchise's admin is not given another role.
    for (const email of ['rudi@contoh.id', 'keuangan@contoh.id', 'budi@contoh.id']) {
      await expect(demo.admin.addGroup(email, 'sementara-123'), email).rejects.toThrow(/sudah dipakai/);
    }
    await expect(demo.admin.addFinance('rudi@contoh.id', 'sementara-123')).rejects.toThrow(/sudah dipakai/);
    await expect(demo.admin.addMember('demo-budi', 'rudi@contoh.id', 'sementara-123')).rejects.toThrow(/sudah dipakai/);

    await demo.admin.setGroupFranchises(id, ['demo-citra']);
    // A franchise that is deleted leaves every list it was on.
    await demo.admin.deleteFranchise('demo-citra');
    expect((await demo.admin.listGroups()).map((user) => user.franchises)).toEqual([['demo-budi'], []]);

    await demo.admin.removeGroup(id);
    expect((await demo.admin.listGroups()).map((user) => user.email)).toEqual([demo.groupAccount.email]);
  });

  it('leaves the platform\'s receipt line to the platform owner, franchise by franchise', async () => {
    const demo = createDemo();
    const row = async (id: string) => (await demo.admin.listFranchises()).franchises.find((franchise) => franchise.id === id)!;
    // Printed everywhere unless switched off.
    expect((await demo.admin.listFranchises()).franchises.every((franchise) => franchise.receipt_line)).toBe(true);
    await demo.admin.setFranchiseReceiptLine('demo-citra', false);
    expect((await row('demo-citra')).receipt_line).toBe(false);
    expect((await row('demo-budi')).receipt_line).toBe(true);
    await demo.admin.setFranchiseReceiptLine('demo-citra', true);
    expect((await row('demo-citra')).receipt_line).toBe(true);
  });

  it('is handed its sign-in with the dashboard address, and told that it only watches', () => {
    const text = groupHandoverText({ email: 'rudi@contoh.id', password: 'sementara-123' }, { dashboard: 'https://booth.contoh.id/#dashboard' });
    expect(text.split('\n').slice(0, 3)).toEqual(['Dashboard: https://booth.contoh.id/#dashboard', 'Email: rudi@contoh.id', 'Password sementara: sementara-123']);
    expect(text).toContain('tidak ada yang bisa diubah');
  });
});
