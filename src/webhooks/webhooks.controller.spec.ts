import { DonacionesService } from 'src/donaciones/donaciones.service';
import { WebhooksController } from './webhooks.controller';

describe('WebhooksController: pagos', () => {
  let stored: any;
  let payment: any;
  let sendMail: jest.Mock;
  let controller: WebhooksController;

  const donador = { id: 'd1', nombre: 'Ana', correo: 'ana@example.com' };

  const notify = async () => {
    await controller.handleMercadoPagoPaymentUpdate(
      { type: 'payment', action: 'payment.updated', id: 1, data: { id: '999' } },
      'one-time'
    );
    await new Promise(resolve => setImmediate(resolve));
  };

  const setStatus = (status: string, detail: string) => {
    payment = { id: 999, transaction_amount: 100, external_reference: 'd1', status, status_detail: detail };
  };

  beforeEach(() => {
    stored = null;
    sendMail = jest.fn();
    const donacionesRepository = {
      findOne: async () => stored && { ...stored },
      save: async (d: any) => (stored = d),
      update: async (_: any, changes: any) => {
        Object.assign(stored, changes);
        return { affected: 1 };
      },
    };
    const service = new DonacionesService(
      { payment: { get: async () => payment } } as any,
      { getOrThrow: () => 'x' } as any,
      { findOneByOrFail: async () => donador } as any,
      donacionesRepository as any,
      {} as any,
      {} as any,
      {} as any,
      { sendMail } as any,
      {} as any,
    );
    controller = new WebhooksController(service);
  });

  it('envía un solo correo para un pago aprobado, aunque se repita el webhook', async () => {
    setStatus('approved', 'accredited');
    await notify();
    await notify();
    expect(stored.status).toBe('approved::accredited');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('guarda un pago rechazado sin enviar correo', async () => {
    setStatus('rejected', 'cc_rejected_other_reason');
    await notify();
    expect(stored.status).toBe('rejected::cc_rejected_other_reason');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('envía el correo cuando un pago pendiente se aprueba', async () => {
    setStatus('pending', 'pending_challenge');
    await notify();
    expect(sendMail).not.toHaveBeenCalled();

    setStatus('approved', 'accredited');
    await notify();
    expect(stored.status).toBe('approved::accredited');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('no reenvía el correo para donaciones guardadas sin status', async () => {
    stored = { id: 'x', status: null, monto: 100, donador };
    setStatus('approved', 'accredited');
    await notify();
    expect(stored.status).toBe('approved::accredited');
    expect(sendMail).not.toHaveBeenCalled();
  });
});
