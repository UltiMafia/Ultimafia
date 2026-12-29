import json
import unittest
from wrapped import build


class WrappedTest(unittest.TestCase):
    def test_vote_rankings_merge_accounts_with_the_same_display_name(self):
        game = dict(type='Mafia', startTime=1780000000000, endTime=1780000120000,
                    players=['a', 'b', 'c'], names=['Ann', 'Bob', 'Ann'],
                    users=[{'id': 'X'}, {'id': 'Y'}, {'id': 'Z'}],
                    playerIdMap=json.dumps({'X': 'a', 'Y': 'b', 'Z': 'c'}), winners=['a'],
                    playerAlignmentMap=json.dumps({'X': 'Village', 'Y': 'Village', 'Z': 'Village'}),
                    history=json.dumps({'1': {'meetings': {'vote': {'actionName': 'Vote to Condemn',
                        'voteRecord': [
                            {'type': 'vote', 'voterId': 'a', 'target': 'b'},
                            {'type': 'vote', 'voterId': 'c', 'target': 'b'},
                            {'type': 'vote', 'voterId': 'b', 'target': 'a'},
                            {'type': 'vote', 'voterId': 'b', 'target': 'c'},
                        ]}}}}))
        people = build([game], 2026)['players']
        self.assertEqual(people['Y']['voted'], [['Ann', 2]])
        self.assertEqual(people['X']['votedBy'], [['Bob', 1]])

    def test_votes_exclude_self_hidden_ballots_and_unvotes(self):
        game = dict(type='Mafia', startTime=1780000000000, endTime=1780000120000,
                    players=['a', 'b', 'c'], names=['Ann', 'Bob', 'Cat'],
                    users=[{'id': 'X'}, {'id': 'Y'}, {'id': 'Z'}],
                    playerIdMap=json.dumps({'X': 'a', 'Y': 'b', 'Z': 'c'}), winners=['a'],
                    playerAlignmentMap=json.dumps({'X': 'Village', 'Y': 'Mafia', 'Z': 'Village'}),
                    history=json.dumps({'1': {'meetings': {
                        'vote': {'actionName': 'Vote to Condemn', 'voteRecord': [
                            {'type': 'vote', 'voterId': 'a', 'target': 'b'},
                            {'type': 'vote', 'voterId': 'a', 'target': 'a'},
                            {'type': 'unvote', 'voterId': 'a'},
                            {'type': 'vote', 'voterId': 'a', 'target': 'c'},
                            {'type': 'vote', 'voterId': 'b', 'target': 'a'},
                            {'type': 'vote', 'voterId': 'b', 'target': 'b'},
                            {'type': 'vote', 'voterId': 'c', 'target': 'b'},
                            {'type': 'vote', 'voterId': 'ghost', 'target': 'b'},
                        ]},
                        'hidden': {'actionName': 'Vote to Condemn', 'anonymousVotes': True,
                                   'voteRecord': [{'type': 'vote', 'voterId': 'a', 'target': 'c'}]},
                    }}}))
        people = build([game], 2026)['players']
        self.assertEqual(people['X']['voted'], [['Bob', 1], ['Cat', 1]])
        self.assertEqual(people['X']['votedBy'], [['Bob', 1]])
        self.assertEqual((people['X']['votes'], people['X']['mafiaVotes']), (2, 1))
        self.assertEqual(people['Y']['voted'], [['Ann', 1]])
        self.assertEqual(people['Y']['votedBy'], [['Ann', 1], ['Cat', 1]])
        self.assertEqual((people['Y']['votes'], people['Y']['mafiaVotes']), (1, 0))
        self.assertEqual((people['Z']['votes'], people['Z']['mafiaVotes']), (1, 1))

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
