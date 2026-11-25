import { useState } from 'react'
import {
  ArrowRight, Check, CreditCard, Info, LockKeyhole, Smartphone, Wallet, X,
} from 'lucide-react'
import { useAuth } from '../auth/AuthContext'

type PaymentMethod = 'card' | 'airtel' | 'orange' | 'mpesa' | 'usdt'

const paymentMethods: Array<{ id: PaymentMethod; name: string; detail: string; icon: typeof CreditCard }> = [
  { id: 'card', name: 'Visa / carte virtuelle', detail: 'PSP et acquéreur nécessaires', icon: CreditCard },
  { id: 'airtel', name: 'Airtel Money', detail: 'API de compte marchand requise', icon: Smartphone },
  { id: 'orange', name: 'Orange Money', detail: 'API de compte marchand requise', icon: Smartphone },
  { id: 'mpesa', name: 'M-PESA', detail: 'API de compte marchand requise', icon: Smartphone },
  { id: 'usdt', name: 'USDT', detail: 'Réseau et adresse à confirmer', icon: Wallet },
]

export function SubscriptionExperience({ onRequestAuth }: { onRequestAuth: () => void }) {
  const { session } = useAuth()
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('card')
  const [checkoutOpen, setCheckoutOpen] = useState(false)

  const continueCheckout = () => {
    if (!session) {
      onRequestAuth()
      return
    }
    setCheckoutOpen(true)
  }

  return (
    <div className="page-content subscription-page">
      <header className="page-title">
        <div>
          <span className="eyebrow">SAFARI PREMIUM</span>
          <h1>Choisissez votre <em>abonnement</em></h1>
          <p>Un paiement sécurisé sera activé après le branchement d’un prestataire officiel.</p>
        </div>
      </header>

      <div className="subscription-layout">
        <section className="subscription-plan">
          <span className="subscription-plan-label">OFFRE MENSUELLE</span>
          <h2>Safari Premium</h2>
          <p className="subscription-price">5 000 <small>FC / mois</small></p>
          <p className="subscription-description">Un accès premium pour soutenir SAFARI MAX et profiter des avantages qui seront proposés au lancement.</p>
          <ul>
            <li><Check size={16}/> Abonnement mensuel, sans engagement</li>
            <li><Check size={16}/> Confirmation après paiement par le prestataire</li>
            <li><Info size={16}/> Prix indicatif : devise à confirmer avant production</li>
          </ul>
          <div className="payment-security-note"><LockKeyhole size={17}/><span>Ne saisissez pas de numéro de carte ou de code Mobile Money dans cette interface de démonstration.</span></div>
        </section>

        <section className="payment-method-panel">
          <div className="payment-section-title">
            <div><span className="eyebrow">ÉTAPE 1</span><h2>Mode de paiement</h2></div>
            <span className="test-mode-pill">DÉMO · AUCUN DÉBIT</span>
          </div>
          <div className="payment-method-list">
            {paymentMethods.map(method => {
              const Icon = method.icon
              return (
                <button
                  type="button"
                  key={method.id}
                  className={`payment-method ${selectedMethod === method.id ? 'selected' : ''}`}
                  aria-pressed={selectedMethod === method.id}
                  onClick={() => setSelectedMethod(method.id)}
                >
                  <span className="payment-method-icon"><Icon size={20}/></span>
                  <span className="payment-method-copy"><b>{method.name}</b><small>{method.detail}</small></span>
                  <span className="payment-method-radio" aria-hidden="true"/>
                </button>
              )
            })}
          </div>
          <button type="button" className="btn-gold payment-continue" onClick={continueCheckout}>
            Continuer en mode démo <ArrowRight size={17}/>
          </button>
          <p className="payment-footnote">Cette étape montre le parcours prévu. Aucun prestataire de paiement ni appel de paiement n’est configuré.</p>
        </section>
      </div>

      <section className="free-plan-card">
        <div><span className="eyebrow">SANS PAIEMENT</span><h2>Continuer gratuitement</h2><p>Le fil social reste consultable sans compte. Créez un compte pour publier, aimer, commenter et suivre des créateurs.</p></div>
        <span className="free-plan-price">0 FC</span>
      </section>

      {checkoutOpen && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) setCheckoutOpen(false)
      }}>
        <section className="upload-modal payment-demo-modal" role="dialog" aria-modal="true" aria-labelledby="payment-demo-title">
          <div className="modal-head">
            <div><span className="eyebrow">PARCOURS DE PAIEMENT</span><h2 id="payment-demo-title">Mode démonstration</h2></div>
            <button type="button" className="icon-btn" onClick={() => setCheckoutOpen(false)} aria-label="Fermer"><X/></button>
          </div>
          <p>Vous avez choisi <b>{paymentMethods.find(method => method.id === selectedMethod)?.name}</b> pour l’abonnement Safari Premium.</p>
          <div className="payment-demo-warning"><Info size={19}/><span>Aucun paiement ne sera envoyé ou débité. En RDC, un compte Mobile Money personnel ne suffit pas : il faut un contrat/API marchand. Aucun numéro ni code secret n’est demandé ici.</span></div>
          <button type="button" className="btn-gold full" onClick={() => setCheckoutOpen(false)}>Compris</button>
        </section>
      </div>}
    </div>
  )
}
