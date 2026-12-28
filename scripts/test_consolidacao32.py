from pathlib import Path
import subprocess
import tempfile
import unittest
import conferir_delivery32 as c
from delivery32 import ROOT

BASE = "35c492434466519b58d0f924d78c93e12037a590"

class Consolidacao(unittest.TestCase):
    def test_espelho_e_atualizacao(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            files={}
            for name in {c.path_for(url) for url in c.MIRROR}:
                files[name]=subprocess.check_output(["git","show",BASE+":www/loja/"+name],cwd=ROOT)
                destination=folder/name
                destination.parent.mkdir(exist_ok=True,parents=True)
                destination.write_bytes(files[name])
            self.assertEqual(c.check(folder),32)
            changes={c.PAGE:c.update(files[c.PAGE])}
            self.assertEqual(set(changes),{c.PAGE})
            for name,content in changes.items():
                self.assertEqual(content,subprocess.check_output(["git","show","f2f6f18ee058f868ae104c7995394012ebd69202:www/loja/"+name],cwd=ROOT))
                (folder/name).write_bytes(content)
            self.assertEqual(c.check(folder,True),31)
            (folder/"vitrine/account.bundle.js").write_bytes(b"divergente")
            with self.assertRaises(SystemExit):
                c.check(folder,True)

if __name__=="__main__":
    unittest.main()
