import json
import unittest
from wrapped import build


class WrappedTest(unittest.TestCase):
    def test_public_games(self):
        game = dict(type='Mafia', startTime=1780000000000, endTime=1780000120000,
                    players=['a', 'b'], names=['Ann', 'Bob'], users=[{'id':'X'}, {'id':'Y'}],
                    playerIdMap=json.dumps({'X':'a', 'Y':'b'}), winners=['a'],
                    history=json.dumps({'1':{'meetings':{'m':{'actionName':'Vote to Condemn',
                        'messages':[{'senderId':'a','content':'Ann @BOB bob bobcat'},
                                    {'senderId':'a','content':'Bob','prefix':'whispers to Bob'},
                                    {'senderId':'a','content':'Bob','abilityName':'Whisper'},
                                    {'senderId':'a','content':'Bob','alive':False},
                                    {'senderId':'Y','content':'Ann!'}]}}}}))
        data = build([game, dict(game, private=True), dict(game, type='Jotto'),
                      dict(game, startTime=1700000000000), dict(game, anonymousGame=True, winners=[])], 2026)
        a = data['players']['X']
        self.assertEqual((a['games'], a['ms'], a['wins'], a['losses']), (2, 240000, 1, 0))
        self.assertEqual(a['said'], [['Bob', 2]])
        self.assertEqual(a['heard'], [['Bob', 1]])
        self.assertEqual(data['players']['Y']['losses'], 1)
        self.assertEqual(a['rank'], 1)
        self.assertEqual(data['population'], 2)
