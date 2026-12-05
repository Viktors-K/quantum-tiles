document.addEventListener('DOMContentLoaded', () => {

    const phiPlus = Q`
        H-X#0
        I-X#1
    `;

    document.body.appendChild(phiPlus.toDom());

    const reportArr = phiPlus.report$().split('\n');

    for (let i = 1; i < reportArr.length - 1; i++) {
        const div = document.createElement('div');
        div.appendChild(document.createTextNode(reportArr[i]));
        document.body.appendChild(div);
        document.body.appendChild(document.createElement('br'));
    }
});