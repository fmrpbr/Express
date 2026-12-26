if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const worker = new URL('./delivery-sw.js', document.currentScript.src);
  navigator.serviceWorker.register(worker).catch(() => {
    console.warn('Express Delivery indisponível para uso offline.');
  });
}
