import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { notifySalesChanged } from '../live/sales-events'
import { assertEncryptionKey } from '../../common/crypto/crypto'
import { applyEncryption } from '../../common/crypto/prisma-encryption'
import { actorStore } from '../../common/actor-context'

const WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'])

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    assertEncryptionKey()   // no key, no start: nothing may be stored in plain text by mistake
    withActor(this)         // first: it may re-issue a write, which must reach the encryption step unencrypted
    applyEncryption(this)
    // Any write to a sale, wherever it comes from, tells the live dashboards and reports to refetch
    this.$use(async (params, next) => {
      const result = await next(params)
      if (params.model === 'Customer' && WRITES.has(params.action)) notifySalesChanged()
      return result
    })
    await this.$connect()
  }
  async onModuleDestroy() { await this.$disconnect() }
}

/**
 * Every transaction started during a request first tells Postgres who the user is (set_config, local to the
 * transaction), so the audit triggers can record it. Writes outside a transaction are recorded as System.
 */
export function withActor(client: PrismaClient) {
  const tx = client.$transaction.bind(client) as (arg: any, opts?: any) => Promise<any>
  const who = (c: any) => c.$executeRaw`SELECT set_config('app.user_id', ${actorStore.getStore() ?? ''}, true)`
  ;(client as any).$transaction = (arg: any, opts?: any) => {
    if (!actorStore.getStore()) return tx(arg, opts)
    if (Array.isArray(arg)) return tx([who(client), ...arg], opts).then((r: any[]) => r.slice(1))
    return tx(async (t: any) => { await who(t); return arg(t) }, opts)
  }
  // A single write to the books made outside a transaction during a request runs in a two-statement one instead,
  // so the audit trigger sees the user too
  client.$use(async (params, next) => {
    if (params.runInTransaction || !params.model || !AUDITED.has(params.model) || !WRITES.has(params.action) || !actorStore.getStore()) return next(params)
    const model = params.model[0].toLowerCase() + params.model.slice(1)
    return tx([who(client), (client as any)[model][params.action](params.args)]).then((r: any[]) => r[1])
  })
}
const AUDITED = new Set(['Voucher', 'VoucherLine', 'VoucherApplication', 'Account', 'AccountingParty', 'ExchangeRate', 'FixedAsset', 'FixedAssetClass', 'PayrollItem', 'PayrollRun', 'PayrollLine', 'PayrollPayment', 'AppSetting', 'BankReconciliation', 'BankTransaction', 'BankRule', 'TaxCode', 'TaxCodeRate', 'TaxDeposit'])
