// Se carga antes que la página para que no parpadee con el tema equivocado.
document.documentElement.style.colorScheme = localStorage.getItem("tema") ?? "light dark";
