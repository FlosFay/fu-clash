export default [{
  files: ['**/*.mjs'],
  languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: {
    PIXI:'readonly', game:'readonly', canvas:'readonly', Hooks:'readonly', foundry:'readonly', ui:'readonly', fromUuid:'readonly',
    Sequence:'readonly', Sequencer:'readonly', AutomatedAnimations:'readonly', FormData:'readonly',
    window:'readonly', document:'readonly', console:'readonly', performance:'readonly', requestAnimationFrame:'readonly', cancelAnimationFrame:'readonly',
    setTimeout:'readonly', clearTimeout:'readonly', Promise:'readonly', Math:'readonly', Set:'readonly', Map:'readonly', Number:'readonly', String:'readonly', JSON:'readonly', Object:'readonly', Array:'readonly', Element:'readonly', CSS:'readonly', matchMedia:'readonly', getComputedStyle:'readonly'
  }},
  rules: { 'no-undef':'error', 'no-unused-vars':['warn',{args:'none'}] }
}];
