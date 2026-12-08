import orderAvailability from '../order-availability.json';

let stripeScript;
async function loadStripe() {
  if (window.Stripe) return;
  if (!stripeScript) stripeScript = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.stripe.com/dahlia/stripe.js';
    const timer = window.setTimeout(() => { script.remove(); stripeScript = null; reject(new Error('Zahlung konnte nicht geladen werden. Bitte erneut versuchen.')); }, 15000);
    script.onload = () => { window.clearTimeout(timer); resolve(); };
    script.onerror = () => { window.clearTimeout(timer); script.remove(); stripeScript = null; reject(new Error('Zahlung konnte nicht geladen werden.')); };
    document.head.append(script);
  });
  await stripeScript;
}
export function preloadStripe() {
  // Begin downloading Stripe.js once the customer reaches the address step.
  // This keeps the payment script out of the initial page load while removing
  // its network latency from the final checkout button click.
  void loadStripe().catch(() => {});
}
export async function openNativeCheckout(result, order, form, onEdit) {
  if (!orderAvailability.acceptingOrders) throw new Error(orderAvailability.message);

  const panel = document.querySelector('#payment-panel');
  const paymentForm = document.querySelector('#payment-form');
  const payButton = document.querySelector('#pay-order');
  const editButton = document.querySelector('#edit-order');
  const errorMessage = document.querySelector('#payment-error');
  const loadingMessage = document.querySelector('#checkout-loading');
  const orderNavigation = form.querySelector('.plate-navigation');
  const inlineCheckout = form.dataset.orderVersion === 'kennzeichen-v1';
  loadingMessage.hidden = false;
  panel.hidden = false;
  if (inlineCheckout) {
    form.hidden = false;
    if (orderNavigation) orderNavigation.hidden = true;
  } else {
    form.hidden = true;
  }
  const formStatus = form.querySelector('.form-status');
  if (formStatus) formStatus.textContent = '';
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.querySelector('#payment-title').focus({ preventScroll: true });
  const elements = [];
  let active = true;
  const cleanup = () => { active = false; loadingMessage.hidden = true; if (orderNavigation) orderNavigation.hidden = false; elements.forEach(element => element.destroy()); paymentForm.onsubmit = null; editButton.onclick = null; };
  try {
  await loadStripe();
  const walletContainer = document.querySelector('#express-payment');
  const money = cents => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const checkout = window.Stripe(result.publishableKey).initCheckoutElementsSdk({
    clientSecret: result.clientSecret,
    // Contact details are already stored on the server-created Stripe customer.
    defaultValues: { billingAddress: { name: order.name, address: { line1: order.street, postal_code: order.postcode, city: order.town, country: 'DE' } } },
    elementsOptions: { appearance: { theme: 'stripe', variables: { colorPrimary: '#092954', colorText: '#092954', borderRadius: '7px', fontFamily: 'Inter, Arial, sans-serif' } } },
  });
  let busy = false;
  let amount = result.amountTotal;
  let totalLabel = money(amount);
    const loaded = await checkout.loadActions();
    if (loaded.type !== 'success') throw new Error(loaded.error?.message || 'Zahlung konnte nicht gestartet werden.');
    const { actions } = loaded;
    const session = actions.getSession();
    function renderTotal(session) {
      if (!active) return;
      amount = session.total.total.minorUnitsAmount;
      totalLabel = (amount / session.minorUnitsAmountDivisor).toLocaleString('de-DE', { style: 'currency', currency: session.currency.toUpperCase() });
      document.querySelector('#checkout-total').textContent = totalLabel;
      if (!busy) {
        payButton.disabled = !session.canConfirm;
        payButton.textContent = amount === 0 ? 'Jetzt bestellen' : `Jetzt ${totalLabel} zahlungspflichtig bestellen`;
      }
    }
    renderTotal(session);
    checkout.on('change', renderTotal);
    document.querySelector('#checkout-summary').textContent = form.querySelector('[data-summary]').textContent.replace(/ · Gesamtpreis:.*$/, '');
    document.querySelector('#checkout-address').textContent = `${order.name} · ${order.street} · ${order.postcode} ${order.town} · ${order.email} · ${order.phone}`;
    errorMessage.textContent = '';
    walletContainer.hidden = true;
    async function confirm(event) {
      if (busy) return;
      if (!orderAvailability.acceptingOrders) {
        payButton.disabled = true;
        errorMessage.textContent = orderAvailability.message;
        return;
      }
      busy = true; payButton.disabled = true; editButton.disabled = true;
      payButton.textContent = 'Zahlung wird geprüft …'; errorMessage.textContent = '';
      try {
        const confirmed = await actions.confirm({ redirect: 'if_required', billingAddress: { name: order.name, address: { line1: order.street, postal_code: order.postcode, city: order.town, country: 'DE' } }, ...(event ? { expressCheckoutConfirmEvent: event } : {}) });
        if (confirmed.type === 'error') throw new Error(confirmed.error.message);
        window.location.assign(`/dankesseite-stripe?session_id=${encodeURIComponent(result.sessionId)}`);
      } catch (error) {
        errorMessage.textContent = error.message || 'Die Zahlung war nicht erfolgreich. Bitte erneut versuchen.';
        busy = false; editButton.disabled = false;
        renderTotal(actions.getSession());
      }
    }
    if (amount > 0) {
      // Name and address come from our order form and are supplied at confirmation.
      const payment = checkout.createPaymentElement({ layout: 'accordion', fields: { billingDetails: { name: 'never', address: 'never' } } }); elements.push(payment); payment.on('ready', () => { if (active) loadingMessage.hidden = true; }); payment.mount('#payment-element');
      const wallets = checkout.createExpressCheckoutElement({ paymentMethods: { link: 'never' } }); elements.push(wallets);
      wallets.on('ready', event => { walletContainer.hidden = !event.availablePaymentMethods || !Object.values(event.availablePaymentMethods).some(Boolean); });
      wallets.on('confirm', event => { void confirm(event); }); wallets.mount('#express-payment');
    }
    if (amount === 0) loadingMessage.hidden = true;
    editButton.disabled = false;
    renderTotal(actions.getSession());
    paymentForm.onsubmit = event => { event.preventDefault(); void confirm(); };
    editButton.onclick = () => { if (busy) return; cleanup(); panel.hidden = true; form.hidden = false; onEdit(); };
  } catch (error) { cleanup(); throw error; }
}
