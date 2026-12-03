import { Inject, Injectable, Logger } from '@nestjs/common';
import { MP_CLIENT } from './mercado-pago.constants';
import { Payment, PreApproval } from 'mercadopago';
import { PaymentCreateRequest } from 'mercadopago/dist/clients/payment/create/types';
import { ConfigService } from '@nestjs/config';
import { PreApprovalRequest, PreApprovalResponse } from 'mercadopago/dist/clients/preApproval/commonTypes';
import { InjectRepository } from '@nestjs/typeorm';
import { Donador } from './entities/donador.entity';
import { CancellationToken, DataSource, IsNull, Repository } from 'typeorm';
import { CreateDonadorDto } from './dtos/create-donor.dto';
import { Fiscal } from './entities/fiscal.entity';
import { EncryptionService } from 'src/encryption/encryption.service';
import { PaymentResponse } from 'mercadopago/dist/clients/payment/commonTypes';
import { Donacion } from './entities/donacion.entity';
import { MailerService } from '@nestjs-modules/mailer';
import { RecurringDonacion } from './entities/recurring-donacion.entity';
import { ActionToken } from './entities/action-token.entity';
import { addHours, endOfMonth, startOfMonth } from 'date-fns';
import jsonwebtoken from 'jsonwebtoken'
import { createReadStream, existsSync } from 'node:fs';
import { basename } from 'node:path';


@Injectable()
export class DonacionesService {
  private readonly logger = new Logger(DonacionesService.name, { timestamp: true });

  constructor(
    @Inject(MP_CLIENT)
    private readonly mercadoPago: {
      payment: Payment,
      preapproval: PreApproval
    },

    private readonly configService: ConfigService,

    @InjectRepository(Donador)
    private readonly donadoresRepository: Repository<Donador>,

    @InjectRepository(Donacion)
    private readonly donacionesRepository: Repository<Donacion>,

    @InjectRepository(RecurringDonacion)
    private readonly recurringRepository: Repository<RecurringDonacion>,

    private readonly dataSource: DataSource,

    private readonly encryptionService: EncryptionService,

    private readonly mailerService: MailerService,

    @InjectRepository(ActionToken)
    private readonly actionTokenRepository: Repository<ActionToken>,
  ) { }



  async saveDonador(dto: CreateDonadorDto) {
    const qr = this.dataSource.createQueryRunner();

    await qr.connect();
    await qr.startTransaction()

    const nombreCompleto = `${dto.nombre} ${dto.apellidoPaterno} ${dto.apellidoMaterno}`;
    let fiscal: Fiscal | null = null;
    try {
      if (dto.needsComprobante) {
        fiscal = new Fiscal();
        const direccionEncrypted = this.encryptionService.encrypt(dto.domicilio);
        fiscal.direccionCipherText = direccionEncrypted.encrypted;
        fiscal.direccionIv = direccionEncrypted.iv;
        fiscal.direccionAuthTag = direccionEncrypted.tag;
        const rfcEncrypted = this.encryptionService.encrypt(dto.rfc);
        fiscal.rfcCipherText = rfcEncrypted.encrypted;
        fiscal.rfcIv = rfcEncrypted.iv;
        fiscal.rfcAuthTag = rfcEncrypted.tag;

        fiscal.persona = dto.tipoPersona;
        fiscal.razonSocial = dto.tipoPersona === 'moral' ? dto.razonSocial : nombreCompleto;
        fiscal.regimenFiscal = `${dto.regimenFiscal.codigo} - ${dto.regimenFiscal.regimen}`;
        fiscal.usoCfdi = `${dto.usoCfdi.codigo} - ${dto.usoCfdi.uso}`;
        await qr.manager.save(fiscal);
      }

      const donador = new Donador();
      donador.nombre = dto.nombre;
      donador.apellidoPaterno = dto.apellidoPaterno;
      donador.apellidoMaterno = dto.apellidoMaterno;
      donador.correo = dto.correo;
      donador.telefono = dto.telefono ? dto.telefono : null;
      donador.canContactMe = dto.canContactMe;
      donador.needsComprobante = dto.needsComprobante;
      if (fiscal) {
        donador.fiscal = fiscal;
      }

      await qr.manager.save(donador);
      await qr.commitTransaction();

      return donador;
    } catch (e) {
      this.logger.error(e);
      await qr.rollbackTransaction();
      throw new Error('No se pude procesar esta donación')
    } finally {
      await qr.release();
    }
  }



  async processOneTimeDonation(body: BodyOneTimeDonationArgs) {
    const { donacion, donador } = body;
    const fees = this.roundToTwo(this.calculateFees(donacion.amount));

    try {
      const res = await this.mercadoPago.payment.create({
        body: {
          transaction_amount: donacion.acceptedFees ? donacion.amount + fees : donacion.amount,
          token: donacion.token,
          description: 'Donación única a Conquistando Sonrisas A.C.',
          installments: 1,
          payment_method_id: donacion.payment_method_id,
          issuer_id: donacion.issuer_id,
          external_reference: donador.donadorId,
          payer: {
            first_name: donador.nombre,
            last_name: donador.apellido,
            email: donador.correo
          },
          three_d_secure_mode: 'optional',
        }
      });

      return {
        paymentId: res.id,
        threeDs: res.three_ds_info
          ? {
            externalResourceURL: res.three_ds_info.external_resource_url,
            creq: res.three_ds_info.creq
          }
          : null
      }
    } catch (e) {
      this.logger.error(e);
      throw new Error('Hubo un problema al procesar la donación');
    }

  }



  async processMonthlyDonation(body: BodyMonthlyDonationArgs) {
    const { donacion, donador } = body;
    const fees = this.roundToTwo(this.calculateFees(donacion.amount));

    try {
      const res = await this.mercadoPago.preapproval.create({
        body: {
          preapproval_plan_id: this.configService.getOrThrow<string>('DONACIONES_RECURRENTES_PREAPPROVAL_PLAN_ID'),
          card_token_id: donacion.token,
          payer_email: donador.correo,
          auto_recurring: {
            frequency: 1,
            frequency_type: 'months',
            currency_id: 'MXN',
            transaction_amount: donacion.acceptedFees ? donacion.amount + fees : donacion.amount
          },
          reason: 'Donación mensual a Conquistando Sonrisas A.C.',
          external_reference: donador.donadorId
        }
      })

      return {
        suscriptionId: res.id,
        status: res.status,
        reason: res.reason,
        amount: res.auto_recurring?.transaction_amount,
        nextPayment: res.next_payment_date,
      };
    } catch (e) {
      this.logger.error(e);
      throw new Error('Hubo un problema al procesar la donación recurrente');
    }
  }



  async saveDonacion(type: 'one-time' | 'monthly', donacionDetails: PaymentResponse) {
    if (!donacionDetails.id || !donacionDetails.transaction_amount) {
      throw new Error('Invalid')
    }

    const donadorId = donacionDetails.external_reference;
    const donador = await this.donadoresRepository.findOneByOrFail({ id: donadorId });

    const donacion = new Donacion();
    donacion.paymentId = donacionDetails.id.toString();
    donacion.monto = donacionDetails.transaction_amount;
    donacion.donador = donador;
    donacion.type = type;
    donacion.status = this.formatPaymentStatus(donacionDetails);

    const createdDonacion = await this.donacionesRepository.save(donacion);
    return {
      donacion: createdDonacion,
      donador
    }
  }



  async getDonacionByPaymentId(paymentId: string) {
    return this.donacionesRepository.findOne({
      where: { paymentId },
      relations: { donador: true }
    });
  }



  isApproved(donacion: Donacion) {
    return !!donacion.status?.startsWith('approved::');
  }



  /**
   * Actualiza el status de una donación ya guardada.
   * Regresa true solo si pasó de pendiente a aprobada con esta llamada.
   */
  async updateDonacionStatus(donacion: Donacion, payment: PaymentResponse) {
    const previous = donacion.status;
    const status = this.formatPaymentStatus(payment);
    if (status === previous) return false;

    // se condiciona al status anterior para que dos webhooks simultaneos no envien dos correos
    const result = await this.donacionesRepository.update(
      { id: donacion.id, status: previous ?? IsNull() },
      { status }
    );
    if (result.affected !== 1) return false;

    donacion.status = status;
    // sin status anterior no se sabe si ya se envio el correo, asi que no se reenvia
    const wasPending = /^(pending|in_process|authorized)::/.test(previous ?? '');
    return wasPending && this.isApproved(donacion);
  }



  private formatPaymentStatus(payment: PaymentResponse) {
    return `${payment.status}::${payment.status_detail}`;
  }



  getPaymentDetails(paymentId: string) {
    return this.mercadoPago.payment.get({
      id: paymentId
    })
  }


  async getSuscriptionDetails(preapprovalId: string) {
    return this.mercadoPago.preapproval.get({
      id: preapprovalId
    })
  }



  async sendThankYouEmailForDonacion(donador: Donador, donacion: Donacion) {
    return this.mailerService.sendMail({
      to: donador.correo,
      from: this.configService.getOrThrow<string>('EMAIL_USER'),
      subject: '¡Muchas gracias por tu donación!',
      template: 'agradecimiento-donacion',
      context: {
        to: donador.correo,
        nombre: donador.nombre,
        imageUrl: this.configService.getOrThrow<string>('IMAGE_URL'),
        phone: this.configService.getOrThrow<string>('CONTACT_PHONE'),
        textMessage: encodeURIComponent('Hola, tengo una duda sobre mi donativo'),
        type: donacion.type === 'monthly' ? 'mensual' : 'única',
        monto: Intl.NumberFormat('es-MX', {
          style: 'currency',
          currency: 'MXN'
        }).format(donacion.monto)
      }
    })
  }


  async generateActionToken(idRecurringDonacion: string, action: string, reason: string) {
    const actionToken = new ActionToken();
    actionToken.idRecurringDonacion = idRecurringDonacion;
    actionToken.action = action;
    actionToken.reason = reason;
    actionToken.expiresAt = addHours(new Date(), 48);
    const saved = await this.actionTokenRepository.save(actionToken)
    return jsonwebtoken.sign({
      sub: saved.id,
    },
      this.configService.getOrThrow<string>('JWT_SECRET'),
      {
        expiresIn: '48h'
      }
    )
  }



  async sendThankYouEmailForRecurringDonacion(donador: Donador, recurring: RecurringDonacion) {
    const token = await this.generateActionToken(recurring.id, 'cancel', 'initial-cancel-token');
    return this.mailerService.sendMail({
      to: donador.correo,
      from: this.configService.getOrThrow<string>('EMAIL_USER'),
      subject: '¡Muchas gracias por registrarte como donador recurrente!',
      template: 'agradecimiento-donacion-recurrente',
      context: {
        phone: this.configService.getOrThrow<string>('CONTACT_PHONE'),
        cancelToken: token,
        nombre: donador.nombre,
        to: donador.correo,
        textMessage: encodeURIComponent('Me gustaría cancelar mi donación recurrente'),
        monto: Intl.NumberFormat('es-MX', {
          style: 'currency',
          currency: 'MXN'
        }).format(recurring.monto)
      }
    })
  }


  async sendCancelTokenTo(donador: Donador, idRecurringDonacion: string) {
    const token = await this.generateActionToken(idRecurringDonacion, 'cancel', 'resend-cancel-token');
    await this.mailerService.sendMail({
      to: donador.correo,
      from: this.configService.getOrThrow<string>('EMAIL_USER'),
      subject: 'Enlace de cancelación de donación recurrente',
      template: 'cancelacion-donacion-recurrente',
      context: {
        to: donador.correo,
        nombre: donador.nombre,
        cancelToken: token,
        phone: this.configService.getOrThrow<string>('CONTACT_PHONE'),
        textMessage: encodeURIComponent('Me gustaría cancelar mi donación recurrente'),
      }
    });

    this.logger.log('Token para cancelar donación recurrente con id ' + idRecurringDonacion + ' fue enviado.')
  }


  async cancelarDonacionRecurrente(idRecurringDonacion: string) {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const recurring = await queryRunner.manager.findOneByOrFail(RecurringDonacion, {
        id: idRecurringDonacion
      })

      await this.mercadoPago.preapproval.update({
        id: recurring.mercadoPagoPreapprovalId,
        body: {
          status: 'cancelled'
        }
      })

      await queryRunner.manager.update(RecurringDonacion, {
        id: idRecurringDonacion,
      }, {
        status: 'canceled',
        cancelledAt: new Date()
      });

      await queryRunner.commitTransaction();

    } catch (err) {
      this.logger.error(err);
      await queryRunner.rollbackTransaction();
      throw new Error('Hubo un error al cancelar donación recurrente')
    } finally {
      await queryRunner.release();
    }
  }



  // se toma 2.89% de tarifas con base en documentacion 
  // de Mercado Libre Solidario (4. Beneficios para los Usuarios Participantes)
  // https://www.mercadolibre.com.mx/ayuda/4942
  private calculateFees(grossAmount: number) {
    return (grossAmount / 0.966476) - grossAmount;
  }



  private roundToTwo(amount: number) {
    return Math.round((amount + Number.EPSILON) * 100) / 100;
  }



  async getRecurringDonacionByMercadoPagoId(mercadoPagoPreapprovalId: string) {
    return this.recurringRepository.findBy({
      mercadoPagoPreapprovalId
    })
  }



  async getRecurringDonacionByActionTokenId(idActionToken: string) {
    return this.actionTokenRepository.findOne({
      where: {
        id: idActionToken
      },
      relations: {
        recurringDonacion: {
          donador: true
        }
      },
      select: {
        id: true,
        expiresAt: true,
        recurringDonacion: {
          id: true,
          monto: true,
          status: true,
          donador: {
            nombre: true,
            correo: true
          }
        }
      }
    })
  }


  async saveRecurringDonacion(details: PreApprovalResponse) {
    if (!details.external_reference) {
      throw new Error('No external reference en preapproval')
    }
    if (!details.id) {
      throw new Error('No id en preapproval');
    }

    if (!details.auto_recurring?.transaction_amount) {
      throw new Error('No transaction_amount en preapproval');
    }

    if (!details.status) {
      throw new Error('No status in preapproval');
    }

    const donador = await this.donadoresRepository.findOneByOrFail({ id: details.external_reference });

    const recurring = new RecurringDonacion();
    recurring.donador = donador;
    recurring.mercadoPagoPreapprovalId = details.id;
    recurring.frequencyType = details.auto_recurring?.frequency_type || 'months';
    recurring.frequency = details.auto_recurring?.frequency || 1;
    recurring.monto = details.auto_recurring?.transaction_amount;
    recurring.status = details.status;

    const savedRecurring = await this.recurringRepository.save(recurring)

    return { donador, recurring: savedRecurring };
  }



  async getDonacionesOfMonth(month: Date) {
    const donaciones = await this.donacionesRepository.createQueryBuilder('d')
      .where(
        'd.createdAt >= :start', { start: startOfMonth(month) }
      )
      .leftJoinAndSelect('d.donador', 'donador')
      .leftJoinAndSelect('donador.fiscal', 'fiscal')
      .andWhere(
        'd.createdAt <= :end', { end: endOfMonth(month) }
      )
      .orderBy('d.createdAt', 'ASC')
      .getMany();

    return donaciones;
  }



  async sendReportFile(filepath: string, emails: string[]) {
    if (!filepath) {
      console.log('NOOO')
    }
    return this.mailerService.sendMail({
      to: emails,
      from: this.configService.getOrThrow<string>('EMAIL_USER'),
      subject: 'Reporte de donaciones',
      attachments: [{
        filename: basename(filepath),
        content: createReadStream(filepath)
      }]
    })
  }
}


type BodyOneTimeDonationArgs = {
  donacion: Pick<PaymentCreateRequest,
    'token' | 'payment_method_id' | 'issuer_id'> & {
      amount: number,
      acceptedFees: boolean
    },
  donador: {
    correo: string,
    nombre: string,
    apellido: string,
    donadorId: string,
  }
}


type BodyMonthlyDonationArgs = {
  donacion: {
    amount: number;
    acceptedFees: boolean;
    token: string;
  },
  donador: {
    correo: string;
    nombre: string;
    apellido: string;
    donadorId: string;
  }
}