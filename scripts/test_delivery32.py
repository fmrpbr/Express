import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import delivery32 as d


class ReleaseCheck(unittest.TestCase):
    def setUp(self):
        self.files = {name:b"anterior" for name in d.BASE}
        page = b'<script src="atendimento.js?v=1"></script><script src="acompanhamento.js?v=1"></script>'
        self.files["index.html"] = page
        self.files["vitrine/index.html"] = page + (
            b'<script src="../loja-modo.js?v=dinheiro-mp-cartao-1"></script>'
            b'<script src="account.bundle.js"></script>'
            b'<script src="../loja-modo.js?v=journey1"></script>')
        self.expected = {n:d.digest(v) for n,v in self.files.items()}

    def test_mismatch_stops_before_output(self):
        for name in self.files:
            with self.subTest(name=name), self.assertRaises(SystemExit):
                d.verify({**self.files,name:b"outra versao"}, self.expected)

    def test_overlay_backup_and_post_check(self):
        with tempfile.TemporaryDirectory() as folder:
            stage = Path(folder)
            for name,content in self.files.items():
                (stage/name).parent.mkdir(exist_ok=True)
                (stage/name).write_bytes(content)
            manifest = stage/"hashes.json"
            manifest.write_text(d.json.dumps(self.expected))
            out = stage/"output"
            remote = {url:self.files[n] for n,url in d.BASE.items()}
            for v in ["journey1","dinheiro-mp-cartao-1"]:
                remote["loja-modo.js?v="+v] = self.files["loja-modo.js"]
            with patch.object(d,"MANIFEST",manifest),patch.object(d,"public",side_effect=remote.__getitem__):
                with patch("sys.argv",["check","--stage",str(stage),"--output",str(out)]):
                    d.main()
                    with self.assertRaises(FileExistsError):
                        d.main()
                changes = out/"atualizar/loja"
                for n in d.MODULES+d.PAGES:
                    self.assertEqual((out/"restaurar/loja"/n).read_bytes(),self.files[n])
                    newer = (changes/n).read_bytes()
                    url = d.BASE[n] if n in d.PAGES else n+"?v="+d.digest(newer)[:12]
                    remote[url] = newer
                self.assertIn(b"account.bundle",remote["vitrine/"])
                self.assertEqual(remote["vitrine/"].count(b"loja-modo.js"),1)
                with patch("sys.argv",["check","--published",str(changes)]):
                    d.main()
                    remote["vitrine/"] = b"erro"
                    with self.assertRaises(SystemExit):
                        d.main()


if __name__ == "__main__":
    unittest.main()
