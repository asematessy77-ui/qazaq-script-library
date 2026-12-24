// Сайт работает и без этого файла. Здесь только ранняя проверка размера и защита от двойной отправки.
for (const form of document.querySelectorAll('form[data-max]')) {
  form.addEventListener('change', (e) => {
    const input = e.target;
    if (input.type !== 'file') return;
    const tooLarge = input.files[0] && input.files[0].size > Number(form.dataset.max);
    input.setCustomValidity(tooLarge ? form.dataset.toolarge : '');
    if (tooLarge) input.reportValidity();
  });
}
for (const form of document.querySelectorAll('form[method=post]')) {
  form.addEventListener('submit', () => {
    // Через тик, чтобы значение нажатой кнопки успело попасть в форму. Скачивания не меняют страницу, поэтому кнопка возвращается.
    setTimeout(() => {
      for (const b of form.querySelectorAll('button')) { b.disabled = true; setTimeout(() => { b.disabled = false; }, 4000); }
    });
  });
}
addEventListener('pageshow', () => { for (const b of document.querySelectorAll('button:disabled')) b.disabled = false; });

// На широком экране фильтры каталога сразу раскрыты.
const more = document.querySelector('.filters .more');
if (more && matchMedia('(min-width: 54.01rem)').matches) more.open = true;

// Панель вкладок сжимается при прокрутке вниз и раскрывается при прокрутке вверх, как в iOS.
let lastY = scrollY;
addEventListener('scroll', () => {
  if (Math.abs(scrollY - lastY) < 8) return;
  document.querySelector('.tabbar')?.classList.toggle('small', scrollY > lastY && scrollY > 80);
  lastY = scrollY;
}, { passive: true });

// Постер плавно перелетает из каталога на страницу сценария.
addEventListener('click', (e) => {
  const poster = e.target.closest?.('.grid a, .shelf a')?.querySelector('.cover');
  if (!poster) return;
  poster.style.viewTransitionName = 'poster';
  setTimeout(() => { poster.style.viewTransitionName = ''; }, 1500);
});
