// Which of the two proposals for browsing done tasks shows, while the owner chooses. Goes with the choice.
//   localStorage.setItem('multiscale.doneBrowse', 'b')

/** a: Done has By day and All. b: Done stays a day at a time, and Search's Done chip lists everything done. */
export const doneOption = (): 'a' | 'b' => (localStorage.getItem('multiscale.doneBrowse') === 'b' ? 'b' : 'a');
